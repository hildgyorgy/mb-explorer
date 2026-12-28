#!/usr/bin/env python3
"""Minimal local UPnP AVTransport bridge for MusicBrainz Explorer."""

import json
import html
import ipaddress
import mimetypes
import os
import re
import secrets
import socket
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path


def bridge_env(name, default=""):
    return os.environ.get(f"MUSICBRAINZ_EXPLORER_{name}", default)


SOAP_NS = "http://schemas.xmlsoap.org/soap/envelope/"
AVT_PREFIX = "urn:schemas-upnp-org:service:AVTransport:"
RENDERING_PREFIX = "urn:schemas-upnp-org:service:RenderingControl:"
BRIDGE_VERSION = "0.3.1"
PORT = int(bridge_env("BRIDGE_PORT", "9181"))
HOST = bridge_env("BRIDGE_HOST", "0.0.0.0")
PARENT_PID = int(bridge_env("BRIDGE_PARENT_PID", "0") or 0)
RENDERER_IP = bridge_env("RENDERER_IP").strip()
site_root_override = bridge_env("SITE_ROOT")
SITE_ROOT = (Path(site_root_override).resolve()
             if site_root_override else
             (Path(sys.executable).resolve().parent.parent / "site"
              if getattr(sys, "frozen", False) else Path(__file__).resolve().parent.parent.parent))
SITE_TOP_LEVEL = {"index.html", "support.html", "generate_library.py", "site.webmanifest", "icon.png",
                  "favicon.ico", "favicon-16x16.png", "favicon-32x32.png",
                  "apple-touch-icon.png", "android-chrome-192x192.png",
                  "android-chrome-512x512.png"}
DEFAULT_ALLOWED_ORIGINS = {"https://hildgyorgy.github.io"}
ALLOWED_ORIGINS = DEFAULT_ALLOWED_ORIGINS | {
    origin.strip().rstrip("/")
    for origin in bridge_env("ALLOWED_ORIGINS").split(",")
    if origin.strip()
}
ALLOWED_HOSTS = {host.strip().lower() for host in
                 bridge_env("ALLOWED_HOSTS").split(",")
                 if host.strip()}


PAIRING_TOKEN = bridge_env("PAIRING_TOKEN").strip()
MAX_QUEUE_ITEMS = 2048
MAX_CONTROL_BODY = 2 * 1024 * 1024
MAX_CLIENT_THREADS = 64
CLIENT_IO_TIMEOUT_SECONDS = 10


def stream_destination(value):
    if not isinstance(value, str) or re.search(r"[\s\x00-\x1f\x7f\\]", value):
        raise ValueError("Invalid Navidrome stream URL")
    url = urllib.parse.urlsplit(value)
    if (url.scheme not in {"http", "https"} or not url.hostname
            or url.username is not None or url.password is not None or "#" in value):
        raise ValueError("Invalid Navidrome stream URL")
    port = url.port
    if port == 0:
        raise ValueError("Invalid Navidrome stream port")
    if port is None:
        port = 443 if url.scheme == "https" else 80
    return url.scheme, url.hostname, port, url.path


def configured_streams(value):
    streams = set()
    for base in filter(None, (entry.strip() for entry in value.split(","))):
        if "?" in base or "#" in base:
            raise ValueError("Navidrome base URLs cannot contain a query or fragment")
        streams.add(stream_destination(base.rstrip("/") + "/rest/stream.view"))
    return streams


ALLOWED_STREAMS = configured_streams(bridge_env("NAVIDROME_URLS"))


def validate_stream(value):
    if stream_destination(value) not in ALLOWED_STREAMS:
        raise ValueError("Navidrome stream endpoint is not allowed by the Bridge settings")


class NoRendererRedirects(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


RENDERER_OPENER = urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRendererRedirects())
MAX_RENDERER_RESPONSE = 1024 * 1024


class BoundedThreadingHTTPServer(ThreadingHTTPServer):
    daemon_threads = True

    def __init__(self, server_address, request_handler, max_workers=MAX_CLIENT_THREADS):
        super().__init__(server_address, request_handler)
        self.worker_slots = threading.BoundedSemaphore(max_workers)

    def process_request(self, request, client_address):
        if not self.worker_slots.acquire(blocking=False):
            self.shutdown_request(request)
            return
        try:
            super().process_request(request, client_address)
        except Exception:
            self.worker_slots.release()
            raise

    def process_request_thread(self, request, client_address):
        try:
            super().process_request_thread(request, client_address)
        finally:
            self.worker_slots.release()


def bounded_read(response, maximum=MAX_RENDERER_RESPONSE):
    length = response.headers.get("Content-Length") if getattr(response, "headers", None) else None
    if length is not None:
        try:
            if int(length) > maximum:
                raise ValueError("Renderer response is too large")
        except (TypeError, ValueError) as error:
            if str(error) == "Renderer response is too large":
                raise
    data = response.read(maximum + 1)
    if len(data) > maximum:
        raise ValueError("Renderer response is too large")
    return data


def renderer_origin(value):
    try:
        url = urllib.parse.urlsplit(value)
        address = ipaddress.IPv4Address(url.hostname or "")
        port = url.port or 80
    except (ValueError, TypeError):
        raise ValueError("Invalid renderer URL") from None
    if (url.scheme != "http" or not private_lan_address(str(address)) or
            url.username is not None or url.password is not None or url.fragment or
            not 1 <= port <= 65535):
        raise ValueError("Renderer URLs must use a private LAN address over HTTP")
    return url.scheme, str(address), port


def validate_renderer_url(value, base_url):
    if renderer_origin(value) != renderer_origin(base_url):
        raise ValueError("Renderer service URL must stay on the description host")


def renderer_request(url, base_url, timeout=5, data=None, headers=None, method=None):
    validate_renderer_url(url, base_url)
    request = urllib.request.Request(url, data=data, headers=headers or {}, method=method)
    return RENDERER_OPENER.open(request, timeout=timeout)


def track_metadata(item, uri):
    def escaped_field(name, fallback=""):
        value = item.get(name)
        return html.escape(value if isinstance(value, str) and value else fallback, quote=True)

    duration = item.get("duration")
    duration_attr = (f' duration="{duration}"'
                     if isinstance(duration, str) and re.fullmatch(r"[0-9]+:[0-5][0-9]:[0-5][0-9]", duration)
                     else "")
    return (
        '<?xml version="1.0" encoding="UTF-8"?>'
        '<DIDL-Lite xmlns="urn:schemas-upnp-org:metadata-1-0/DIDL-Lite/" '
        'xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:upnp="urn:schemas-upnp-org:metadata-1-0/upnp/">'
        f'<item id="{item["trackId"]}" parentID="0" restricted="1">'
        f'<dc:title>{escaped_field("title", "Navidrome track")}</dc:title>'
        f'<upnp:artist>{escaped_field("artist")}</upnp:artist>'
        f'<upnp:album>{escaped_field("album")}</upnp:album>'
        '<upnp:class>object.item.audioItem.musicTrack</upnp:class>'
        f'<res protocolInfo="http-get:*:{escaped_field("mime", "audio/flac")}:*"{duration_attr}>'
        f'{html.escape(uri)}</res></item></DIDL-Lite>'
    )


def xml_value(node, name):
    return next((x.text or "" for x in node.iter()
                 if x.tag.rsplit("}", 1)[-1] == name), "")


def upnp_clock(value):
    hours, remaining = divmod(max(0, int(value)), 3600)
    minutes, seconds = divmod(remaining, 60)
    return f"{hours}:{minutes:02d}:{seconds:02d}"


def clock_seconds(value):
    try:
        parts = str(value or "").split(":")
        if len(parts) != 3:
            return None
        hours, minutes = int(parts[0]), int(parts[1])
        seconds = float(parts[2])
        if hours < 0 or not 0 <= minutes < 60 or not 0 <= seconds < 60:
            return None
        return hours * 3600 + minutes * 60 + seconds
    except (TypeError, ValueError):
        return None


def private_lan_address(value):
    try:
        address = ipaddress.IPv4Address(value)
    except ipaddress.AddressValueError:
        return None
    ranges = (ipaddress.IPv4Network("10.0.0.0/8"),
              ipaddress.IPv4Network("172.16.0.0/12"),
              ipaddress.IPv4Network("192.168.0.0/16"))
    return address if any(address in network for network in ranges) else None


def mac_multicast_interface():
    try:
        route = subprocess.run(
            ["/sbin/route", "-n", "get", "239.255.255.250"],
            capture_output=True, text=True, timeout=2, check=False)
        return next((line.split(":", 1)[1].strip()
                     for line in route.stdout.splitlines()
                     if line.strip().startswith("interface:")), "")
    except (OSError, subprocess.TimeoutExpired):
        return ""


def mac_subnet_candidates(interface):
    if not interface:
        return []
    try:
        details = subprocess.run(["/sbin/ifconfig", interface],
                                 capture_output=True, text=True, timeout=2,
                                 check=False).stdout
    except (OSError, subprocess.TimeoutExpired):
        return []
    match = re.search(r"\binet\s+(\d+\.\d+\.\d+\.\d+)\s+netmask\s+(0x[\da-fA-F]+|\d+\.\d+\.\d+\.\d+)", details)
    if not match:
        return []
    address = private_lan_address(match.group(1))
    if not address:
        return []
    mask = match.group(2)
    if mask.startswith("0x"):
        mask = str(ipaddress.IPv4Address(int(mask, 16)))
    try:
        network = ipaddress.IPv4Network(f"{address}/{mask}", strict=False)
    except ValueError:
        return []
    if network.num_addresses > 256:
        network = ipaddress.IPv4Network(f"{address}/24", strict=False)
    return [str(host) for host in network.hosts() if host != address]


def receive_ssdp(sock, found, duration):
    deadline = time.monotonic() + duration
    while time.monotonic() < deadline:
        sock.settimeout(max(0.01, deadline - time.monotonic()))
        try:
            data, address = sock.recvfrom(65535)
        except socket.timeout:
            break
        headers = {}
        for line in data.decode("utf-8", "replace").split("\r\n"):
            if ":" in line:
                key, value = line.split(":", 1)
                headers[key.lower()] = value.strip()
        location = headers.get("location")
        if location:
            found[location] = {"location": location, "address": address[0]}


def discover():
    message = ("M-SEARCH * HTTP/1.1\r\n"
               "HOST: 239.255.255.250:1900\r\n"
               'MAN: "ssdp:discover"\r\nMX: 1\r\n'
               "ST: urn:schemas-upnp-org:device:MediaRenderer:1\r\n\r\n")
    sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    found = {}
    try:
        interface = ""
        if sys.platform == "darwin":
            # macOS can reject multicast with EHOSTUNREACH unless the socket is
            # bound to the interface selected by its multicast route.
            interface = mac_multicast_interface()
            try:
                if interface:
                    sock.setsockopt(socket.IPPROTO_IP, 25, socket.if_nametoindex(interface))
            except OSError:
                pass
        for target in ("urn:schemas-upnp-org:device:MediaRenderer:2",
                       "urn:schemas-upnp-org:device:MediaRenderer:1"):
            multicast_message = message.replace(
                "ST: urn:schemas-upnp-org:device:MediaRenderer:1", f"ST: {target}")
            try:
                sock.sendto(multicast_message.encode(), ("239.255.255.250", 1900))
            except OSError:
                if not RENDERER_IP and sys.platform != "darwin":
                    raise
        direct_address = private_lan_address(RENDERER_IP) if RENDERER_IP else None
        if direct_address:
            try:
                direct_message = message.replace(
                    "HOST: 239.255.255.250:1900", f"HOST: {direct_address}:1900").replace(
                    "ST: urn:schemas-upnp-org:device:MediaRenderer:1", "ST: ssdp:all")
                sock.sendto(direct_message.encode(), (str(direct_address), 1900))
            except OSError:
                pass
        receive_ssdp(sock, found, 3 if direct_address else 1.5)
        if not found and sys.platform == "darwin":
            # Match the native app's bounded /24 deep search when multicast
            # misses a renderer across wired/Wi-Fi network segments.
            targets = ("urn:schemas-upnp-org:device:MediaRenderer:2",
                       "urn:schemas-upnp-org:device:MediaRenderer:1",
                       "upnp:rootdevice")
            for host in mac_subnet_candidates(interface):
                for target in targets:
                    direct_message = message.replace(
                        "HOST: 239.255.255.250:1900", f"HOST: {host}:1900").replace(
                        "ST: urn:schemas-upnp-org:device:MediaRenderer:1", f"ST: {target}")
                    try:
                        sock.sendto(direct_message.encode(), (host, 1900))
                    except OSError:
                        continue
            receive_ssdp(sock, found, 4)
    finally:
        sock.close()
    return list(found.values())


def renderer_from_description(url, address=""):
    renderer_origin(url)
    if address and private_lan_address(address) is None:
        raise ValueError("SSDP response did not come from a private LAN address")
    if address and str(ipaddress.IPv4Address(address)) != renderer_origin(url)[1]:
        raise ValueError("Renderer description address did not match the SSDP sender")
    with renderer_request(url, url, timeout=5) as response:
        root = ET.fromstring(bounded_read(response))
    transport_services = []
    rendering_services = []
    for service in root.iter():
        if service.tag.rsplit("}", 1)[-1] != "service":
            continue
        service_type = xml_value(service, "serviceType")
        control = xml_value(service, "controlURL")
        if service_type.startswith(AVT_PREFIX) and control:
            control_url = urllib.parse.urljoin(url, control)
            validate_renderer_url(control_url, url)
            transport_services.append((service_type, control_url))
        if service_type.startswith(RENDERING_PREFIX) and control:
            scpd = xml_value(service, "SCPDURL")
            control_url = urllib.parse.urljoin(url, control)
            scpd_url = urllib.parse.urljoin(url, scpd) if scpd else ""
            validate_renderer_url(control_url, url)
            if scpd_url:
                validate_renderer_url(scpd_url, url)
            rendering_services.append((service_type, control_url, scpd_url))
    if not transport_services:
        raise RuntimeError("AVTransport service not found")
    service_type, control_url = max(transport_services, key=lambda x: int(x[0].rsplit(":", 1)[-1]))
    result = {"id": xml_value(root, "UDN") or url,
            "descriptionUrl": url, "address": address or renderer_origin(url)[1],
            "friendlyName": xml_value(root, "friendlyName") or "UPnP renderer",
            "manufacturer": xml_value(root, "manufacturer"),
            "modelName": xml_value(root, "modelName"),
            "serviceType": service_type, "controlUrl": control_url}
    if rendering_services:
        rendering_type, rendering_url, scpd_url = max(
            rendering_services, key=lambda x: int(x[0].rsplit(":", 1)[-1]))
        result.update(renderingControlServiceType=rendering_type,
                      renderingControlUrl=rendering_url,
                      renderingControlScpdUrl=scpd_url)
    return result


def renderer_still_owns_address(renderer):
    try:
        refreshed = renderer_from_description(renderer["descriptionUrl"], renderer.get("address", ""))
        return refreshed["id"] == renderer["id"]
    except Exception:
        return False


def rendering_service(renderer):
    if not renderer.get("renderingControlUrl"):
        raise ValueError("Renderer volume control is unavailable")
    return {**renderer, "serviceType": renderer["renderingControlServiceType"],
            "controlUrl": renderer["renderingControlUrl"]}


def volume_range(renderer):
    scpd_url = renderer.get("renderingControlScpdUrl")
    if not scpd_url:
        return 0, 100
    try:
        with renderer_request(scpd_url, renderer.get("descriptionUrl", scpd_url), timeout=3) as response:
            root = ET.fromstring(bounded_read(response))
        for variable in root.iter():
            if variable.tag.rsplit("}", 1)[-1] == "stateVariable" and xml_value(variable, "name") == "Volume":
                for child in variable:
                    if child.tag.rsplit("}", 1)[-1] == "allowedValueRange":
                        minimum = int(xml_value(child, "minimum") or 0)
                        maximum = int(xml_value(child, "maximum") or 100)
                        if 0 <= minimum < maximum:
                            return minimum, maximum
    except (OSError, ValueError, ET.ParseError):
        pass
    return 0, 100


def local_address_for(renderer):
    target = renderer.get("address") or urllib.parse.urlsplit(
        renderer.get("controlUrl", "")).hostname
    if not target:
        raise RuntimeError("Renderer network address is unavailable")
    sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        sock.connect((target, 1900))
        return sock.getsockname()[0]
    finally:
        sock.close()


def soap_call(renderer, action, arguments=()):
    envelope = ET.Element(ET.QName(SOAP_NS, "Envelope"),
                         {ET.QName(SOAP_NS, "encodingStyle"):
                          "http://schemas.xmlsoap.org/soap/encoding/"})
    body = ET.SubElement(envelope, ET.QName(SOAP_NS, "Body"))
    action_node = ET.SubElement(body, ET.QName(renderer["serviceType"], action))
    for name, value in arguments:
        ET.SubElement(action_node, name).text = str(value)
    request = urllib.request.Request(
        renderer["controlUrl"], data=ET.tostring(envelope, encoding="utf-8",
        xml_declaration=True), method="POST",
        headers={"Content-Type": 'text/xml; charset="utf-8"',
                 "SOAPAction": f'"{renderer["serviceType"]}#{action}"'})
    base_url = renderer.get("descriptionUrl", renderer["controlUrl"])
    validate_renderer_url(renderer["controlUrl"], base_url)
    with RENDERER_OPENER.open(request, timeout=15) as response:
        return ET.fromstring(bounded_read(response))


def soap_text(renderer, action, arguments=(), names=()):
    root = soap_call(renderer, action, arguments)
    values = {node.tag.rsplit("}", 1)[-1]: (node.text or "") for node in root.iter()}
    return {name: values.get(name, "") for name in names}


class BridgeState:
    def __init__(self):
        self.lock = threading.Lock()
        self.scan_lock = threading.Lock()
        self.renderers = {}
        self.queue = {}
        self.last_next = {}
        self.last_current = {}
        self.set_next_unsupported = set()
        self.transport_locks = {}
        self.volume_ranges = {}

    def transport_lock(self, renderer_id):
        with self.lock:
            return self.transport_locks.setdefault(renderer_id, threading.Lock())

    def volume_range(self, renderer):
        renderer_id = renderer["id"]
        with self.lock:
            cached = self.volume_ranges.get(renderer_id)
        if cached:
            return cached
        limits = volume_range(renderer)
        with self.lock:
            return self.volume_ranges.setdefault(renderer_id, limits)

    def refresh(self):
        if not self.scan_lock.acquire(blocking=False):
            with self.lock:
                cached = list(self.renderers.values())
            if cached:
                return cached
            with self.scan_lock:
                with self.lock:
                    return list(self.renderers.values())
        try:
            candidates = {}
            for item in discover():
                try:
                    renderer = renderer_from_description(
                        item["location"], item.get("address", ""))
                    candidates.setdefault(renderer["id"], {})[renderer["address"]] = renderer
                except Exception:
                    continue
            with self.lock:
                previous_renderers = dict(self.renderers)
            found = {}
            ambiguous = []
            for renderer_id, by_address in candidates.items():
                previous = previous_renderers.get(renderer_id)
                if len(by_address) > 1:
                    if not previous or not renderer_still_owns_address(previous):
                        ambiguous.append(renderer_id)
                    continue
                candidate = next(iter(by_address.values()))
                if (previous and previous.get("address") != candidate["address"] and
                        renderer_still_owns_address(previous)):
                    continue
                found[renderer_id] = candidate
            with self.lock:
                for renderer_id in ambiguous:
                    self.renderers.pop(renderer_id, None)
                self.renderers.update(found)
                return list(self.renderers.values())
        finally:
            self.scan_lock.release()

    def get(self, renderer_id):
        with self.lock:
            renderer = self.renderers.get(renderer_id)
        if not renderer:
            self.refresh()
            with self.lock:
                renderer = self.renderers.get(renderer_id)
        if not renderer:
            raise KeyError("renderer not found")
        return renderer

    def prepare_queue(self, renderer, source_items):
        items = []
        track_ids = set()
        for item in source_items:
            if not isinstance(item, dict):
                raise ValueError("Invalid queue item")
            track_id = item.get("trackId")
            if (not isinstance(track_id, str) or not re.fullmatch(r"[a-zA-Z0-9_-]{1,64}", track_id)
                    or track_id in track_ids):
                raise ValueError("Invalid queue track identifier")
            track_ids.add(track_id)
            source = item.get("uri")
            validate_stream(source)
            uri = item.get("rendererUri", "")
            if not uri:
                raise ValueError("A Local URL for UPnP is required for direct renderer playback")
            validate_stream(uri)
            items.append({"uri": uri, "trackId": track_id, "metadata": track_metadata(item, uri)})
        return items

    def current_track_id(self, renderer_id, uri):
        with self.lock:
            return next((item["trackId"] for item in self.queue.get(renderer_id, [])
                         if item["uri"] == uri), None)


STATE = BridgeState()


def set_renderer_next(renderer, item):
    renderer_id = renderer["id"]
    if renderer_id in STATE.set_next_unsupported:
        return
    if STATE.last_next.get(renderer_id) == item["uri"]:
        return
    try:
        soap_call(renderer, "SetNextAVTransportURI", [("InstanceID", 0),
            ("NextURI", item["uri"]), ("NextURIMetaData", item.get("metadata", ""))])
    except urllib.error.HTTPError as error:
        try:
            fault = ET.fromstring(bounded_read(error))
            code = int(xml_value(fault, "errorCode") or 0)
        except (ET.ParseError, ValueError):
            code = 0
        if code in {401, 501}:
            STATE.set_next_unsupported.add(renderer_id)
        raise
    STATE.last_next[renderer_id] = item["uri"]


def poll_renderer_queue(renderer, items):
    renderer_id = renderer["id"]
    with STATE.transport_lock(renderer_id):
        if STATE.queue.get(renderer_id) is not items:
            return
        current = soap_text(renderer, "GetMediaInfo", [("InstanceID", 0)], ("CurrentURI",)).get("CurrentURI", "")
        index = next((i for i, item in enumerate(items) if item["uri"] == current), -1)
        if index < 0:
            return
        if index + 1 < len(items):
            try:
                set_renderer_next(renderer, items[index + 1])
            except Exception:
                pass
        state = soap_text(renderer, "GetTransportInfo", [("InstanceID", 0)], ("CurrentTransportState",)).get("CurrentTransportState", "")
        if state == "TRANSITIONING":
            return
        if state == "STOPPED":
            position = soap_text(renderer, "GetPositionInfo", [("InstanceID", 0)],
                                 ("RelTime", "TrackDuration"))
            elapsed = clock_seconds(position.get("RelTime"))
            duration = clock_seconds(position.get("TrackDuration"))
            if (index + 1 < len(items) and elapsed is not None and duration is not None and
                    duration > 0 and elapsed >= duration - 3):
                next_item = items[index + 1]
                soap_call(renderer, "SetAVTransportURI", [("InstanceID", 0),
                    ("CurrentURI", next_item["uri"]), ("CurrentURIMetaData", next_item.get("metadata", ""))])
                soap_call(renderer, "Play", [("InstanceID", 0), ("Speed", 1)])
                STATE.last_current[renderer_id] = next_item["uri"]
                STATE.last_next.pop(renderer_id, None)
                return
        if STATE.last_current.get(renderer_id) != current:
            if state == "STOPPED":
                soap_call(renderer, "Play", [("InstanceID", 0), ("Speed", 1)])
            STATE.last_current[renderer_id] = current


def queue_watcher():
    while True:
        threading.Event().wait(1)
        with STATE.lock:
            queues = list(STATE.queue.items())
            renderers = dict(STATE.renderers)
        for renderer_id, items in queues:
            renderer = renderers.get(renderer_id)
            if not renderer or not items:
                continue
            try:
                poll_renderer_queue(renderer, items)
            except Exception:
                continue


threading.Thread(target=queue_watcher, daemon=True).start()


def parent_watcher():
    if not PARENT_PID:
        return
    while True:
        threading.Event().wait(1)
        if os.getppid() != PARENT_PID:
            os._exit(0)


if PARENT_PID:
    threading.Thread(target=parent_watcher, daemon=True).start()


class Handler(BaseHTTPRequestHandler):
    def setup(self):
        super().setup()
        self.connection.settimeout(CLIENT_IO_TIMEOUT_SECONDS)

    def log_message(self, *_):
        pass

    def allowed_origin(self):
        origin = self.headers.get("Origin", "").strip().rstrip("/")
        if not origin:
            return ""
        if origin in ALLOWED_ORIGINS:
            return origin
        try:
            parsed = urllib.parse.urlsplit(origin)
            if parsed.scheme in {"http", "https"} and parsed.hostname in {
                    "localhost", "127.0.0.1", "::1"}:
                return origin
        except ValueError:
            pass
        return None

    def is_loopback_client(self):
        try:
            return ipaddress.ip_address(self.client_address[0]).is_loopback
        except ValueError:
            return False

    def host_allowed(self):
        try:
            host = urllib.parse.urlsplit("//" + self.headers.get("Host", "")).hostname
        except ValueError:
            return False
        if not host:
            return False
        host = host.lower()
        if host in {"localhost", "127.0.0.1", "::1"} | ALLOWED_HOSTS:
            return True
        # Tailscale Serve forwards the public HTTPS page's requests to this
        # loopback listener. Its ts.net Host is safe only with an allowed Origin.
        return (host.endswith(".ts.net") and
                self.headers.get("Origin", "").strip().rstrip("/") in ALLOWED_ORIGINS)

    def allow_control_request(self):
        return (self.is_loopback_client() and self.host_allowed() and
                self.allowed_origin() is not None)

    def paired(self):
        expected = f"Bearer {PAIRING_TOKEN}".encode()
        authorization = self.headers.get("Authorization", "").encode()
        return bool(PAIRING_TOKEN) and secrets.compare_digest(authorization, expected)

    def authorize_control(self):
        if not self.allow_control_request():
            self.send_json(403, {"error": "local control access denied"})
            return False
        if not self.paired():
            self.send_json(401, {"error": "Bridge pairing code required"})
            return False
        return True

    def send_cors_headers(self):
        origin = self.allowed_origin()
        if origin:
            self.send_header("Access-Control-Allow-Origin", origin)
            self.send_header("Vary", "Origin")

    def send_json(self, status, payload):
        data = json.dumps(payload).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.send_cors_headers()
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(data)

    def serve_site(self, path, head_only=False):
        if not self.is_loopback_client() or not self.host_allowed():
            self.send_error(403, "Local website access only")
            return
        relative = urllib.parse.unquote(path).lstrip("/") or "index.html"
        if relative not in SITE_TOP_LEVEL and not relative.startswith("assets/"):
            self.send_error(404, "Not found")
            return
        target = (SITE_ROOT / relative).resolve()
        try:
            target.relative_to(SITE_ROOT / "assets" if relative.startswith("assets/") else SITE_ROOT)
        except ValueError:
            self.send_error(404, "Not found")
            return
        if not target.is_file():
            self.send_error(404, "Not found")
            return
        content_type = mimetypes.guess_type(str(target))[0] or "application/octet-stream"
        if target.suffix in {".js", ".mjs"}:
            content_type = "text/javascript"
        size = target.stat().st_size
        self.send_response(200)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(size))
        self.send_header("Cache-Control", "no-cache")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Content-Security-Policy", "frame-ancestors 'none'")
        self.send_header("Referrer-Policy", "no-referrer")
        self.end_headers()
        if not head_only:
            self.connection.settimeout(None)
            with target.open("rb") as source:
                while chunk := source.read(128 * 1024):
                    self.wfile.write(chunk)

    def do_OPTIONS(self):
        if not self.allow_control_request():
            return self.send_json(403, {"error": "local control access denied"})
        self.send_response(204)
        self.send_cors_headers()
        self.send_header("Access-Control-Allow-Headers", "Authorization, Content-Type")
        self.send_header("Access-Control-Allow-Methods", "GET,POST,OPTIONS")
        if self.headers.get("Access-Control-Request-Private-Network") == "true":
            self.send_header("Access-Control-Allow-Private-Network", "true")
        self.end_headers()

    def read_json(self):
        length = int(self.headers.get("Content-Length", "0"))
        if not 0 <= length <= MAX_CONTROL_BODY:
            raise ValueError("Invalid control request size")
        body = json.loads(self.rfile.read(length) or b"{}")
        if not isinstance(body, dict):
            raise ValueError("Expected a JSON object")
        return body

    def do_GET(self):
        try:
            path = urllib.parse.urlsplit(self.path).path
            parts = path.strip("/").split("/")
            if path == "/" or path.lstrip("/") in SITE_TOP_LEVEL or path.startswith("/assets/"):
                return self.serve_site(path)
            if not self.allow_control_request():
                return self.send_json(403, {"error": "local control access denied"})
            if self.path == "/health":
                return self.send_json(200, {"ok": True})
            if not self.paired():
                return self.send_json(401, {"error": "Bridge pairing code required"})
            if path == "/renderers":
                return self.send_json(200, {"protocol": 2, "renderers": STATE.refresh()})
            if len(parts) == 3 and parts[0] == "renderers" and parts[2] == "state":
                renderer = STATE.get(urllib.parse.unquote(parts[1]))
                transport = soap_text(renderer, "GetTransportInfo", [("InstanceID", 0)], ("CurrentTransportState", "CurrentTransportStatus"))
                position = soap_text(renderer, "GetPositionInfo", [("InstanceID", 0)], ("TrackDuration", "RelTime", "Track"))
                media = soap_text(renderer, "GetMediaInfo", [("InstanceID", 0)], ("CurrentURI",))
                track_id = STATE.current_track_id(renderer["id"], media.get("CurrentURI", ""))
                return self.send_json(200, {**transport, **position, "trackId": track_id})
            if len(parts) == 3 and parts[0] == "renderers" and parts[2] == "volume":
                renderer = STATE.get(urllib.parse.unquote(parts[1]))
                if not renderer.get("renderingControlUrl"):
                    return self.send_json(404, {"error": "renderer volume control unavailable"})
                service = rendering_service(renderer)
                minimum, maximum = STATE.volume_range(renderer)
                current = int(soap_text(service, "GetVolume", [("InstanceID", 0),
                    ("Channel", "Master")], ("CurrentVolume",))["CurrentVolume"])
                return self.send_json(200, {"volume": current, "min": minimum, "max": maximum})
            return self.send_json(404, {"error": "not found"})
        except Exception:
            self.send_json(502, {"error": "Bridge request failed"})

    def do_HEAD(self):
        try:
            path = urllib.parse.urlsplit(self.path).path
            parts = path.strip("/").split("/")
            if path == "/" or path.lstrip("/") in SITE_TOP_LEVEL or path.startswith("/assets/"):
                return self.serve_site(path, head_only=True)
            self.send_response(404)
            self.end_headers()
        except Exception:
            self.send_json(502, {"error": "Bridge request failed"})

    def do_POST(self):
        try:
            if not self.authorize_control():
                return
            parts = urllib.parse.urlsplit(self.path).path.strip("/").split("/")
            if len(parts) < 2 or parts[0] != "renderers":
                return self.send_json(404, {"error": "not found"})
            renderer = STATE.get(urllib.parse.unquote(parts[1]))
            body = self.read_json()
            action = parts[2] if len(parts) > 2 else ""
            if action == "queue":
                source_items = body.get("items")
                if not isinstance(source_items, list) or not 0 < len(source_items) <= MAX_QUEUE_ITEMS:
                    return self.send_json(400, {"error": "Invalid Bridge queue size"})
                items = STATE.prepare_queue(renderer, source_items)
                current = items[0]
                next_uri = items[1] if len(items) > 1 else None
                renderer_id = renderer["id"]
                with STATE.transport_lock(renderer_id):
                    soap_call(renderer, "SetAVTransportURI", [("InstanceID", 0),
                        ("CurrentURI", current["uri"]),
                        ("CurrentURIMetaData", current.get("metadata", ""))])
                    STATE.last_next.pop(renderer_id, None)
                    if next_uri:
                        try:
                            set_renderer_next(renderer, next_uri)
                        except Exception:
                            # The current item can play even without SetNextAVTransportURI.
                            pass
                    with STATE.lock:
                        STATE.queue[renderer_id] = items
                    STATE.last_current[renderer_id] = current["uri"]
                return self.send_json(200, {"ok": True})
            if action == "seek":
                target = upnp_clock(body.get("seconds", 0))
                with STATE.transport_lock(renderer["id"]):
                    soap_call(renderer, "Seek", [("InstanceID", 0), ("Unit", "REL_TIME"), ("Target", target)])
                return self.send_json(200, {"ok": True})
            if action == "volume":
                if not renderer.get("renderingControlUrl"):
                    return self.send_json(404, {"error": "renderer volume control unavailable"})
                service = rendering_service(renderer)
                minimum, maximum = STATE.volume_range(renderer)
                level = body.get("volume")
                if type(level) is not int or not minimum <= level <= maximum:
                    return self.send_json(400, {"error": f"volume must be between {minimum} and {maximum}"})
                soap_call(service, "SetVolume", [("InstanceID", 0), ("Channel", "Master"),
                    ("DesiredVolume", level)])
                return self.send_json(200, {"volume": level, "min": minimum, "max": maximum})
            if action in {"play", "pause", "stop", "next", "previous"}:
                names = {"play": ("Play", [("Speed", 1)]),
                         "pause": ("Pause", []), "stop": ("Stop", []),
                         "next": ("Next", [("Unit", "TRACK")]),
                         "previous": ("Previous", [("Unit", "TRACK")])}
                name, args = names[action]
                with STATE.transport_lock(renderer["id"]):
                    if action == "stop":
                        with STATE.lock:
                            STATE.queue.pop(renderer["id"], None)
                        STATE.last_current.pop(renderer["id"], None)
                        STATE.last_next.pop(renderer["id"], None)
                    soap_call(renderer, name, [("InstanceID", 0)] + args)
                return self.send_json(200, {"ok": True})
            return self.send_json(404, {"error": "unknown action"})
        except KeyError:
            self.send_json(404, {"error": "Renderer not found"})
        except ValueError as error:
            if str(error) == "Navidrome stream endpoint is not allowed by the Bridge settings":
                self.send_json(400, {"error": "Navidrome stream address is not allowed. Configure Navidrome URLs in the Bridge menu."})
            else:
                self.send_json(400, {"error": "Invalid request or Navidrome stream endpoint"})
        except Exception:
            self.send_json(502, {"error": "Renderer command failed"})


if __name__ == "__main__":
    if "--runtime-info" in sys.argv[1:]:
        import pyexpat
        print(f"Python {sys.version.split()[0]}; Expat {pyexpat.EXPAT_VERSION}")
        raise SystemExit(0)
    server = BoundedThreadingHTTPServer((HOST, PORT), Handler)
    local_host = "localhost" if HOST in {"0.0.0.0", "::"} else HOST
    print(f"MusicBrainz Explorer UPnP bridge running. Local address: http://{local_host}:{PORT}",
          flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
