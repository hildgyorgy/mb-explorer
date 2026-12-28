import io
import socket
import sys
import tempfile
import threading
import time
import unittest
from http.client import HTTPConnection
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import call, patch

sys.path.insert(0, str(Path(__file__).resolve().parent / "upnp-bridge"))
import upnp_bridge as bridge


class DiscoveryTests(unittest.TestCase):
    def setUp(self):
        token = patch.object(bridge, "PAIRING_TOKEN", "test-pairing-code")
        allowed = patch.object(bridge, "ALLOWED_STREAMS", bridge.configured_streams(
            "http://music.test, https://music.example.test/prefix"))
        for setting in (token, allowed):
            setting.start()
            self.addCleanup(setting.stop)
        self.control_headers = {"Host": "127.0.0.1:9181", "Authorization": "Bearer test-pairing-code"}

    def test_browser_pages_forbid_form_navigation_and_probe_inline_code(self):
        root = Path(__file__).resolve().parents[1]
        for name in ("index.html", "support.html"):
            contents = (root / name).read_text(encoding="utf-8")
            self.assertIn("form-action 'none'", contents)
        probe = (root / "tools/navidrome-probe.html").read_text(encoding="utf-8")
        self.assertIn("script-src 'self'", probe)
        self.assertIn("style-src 'self'", probe)
        self.assertIn("connect-src 'self' https:", probe)
        self.assertNotRegex(probe, r"<script>(?!\s*</script>)")
        self.assertNotRegex(probe, r"<style>(?!\s*</style>)")

    def test_queue_rejects_non_http_stream_sources(self):
        state = bridge.BridgeState()
        for uri in ("file:///etc/passwd", "ftp://example.test/music"):
            with self.assertRaises(ValueError):
                state.prepare_queue({}, [{"uri": uri, "trackId": "track-0"}])

    def test_queue_requires_and_validates_direct_renderer_endpoint(self):
        state = bridge.BridgeState()
        stream = "https://music.example.test/prefix/rest/stream.view?id=fixture"
        direct = "http://music.test/rest/stream.view?id=fixture"
        items = state.prepare_queue({}, [
            {"uri": stream, "trackId": "track-0", "rendererUri": direct},
        ])
        self.assertEqual(items[0]["uri"], direct)
        with self.assertRaisesRegex(ValueError, "Local URL for UPnP is required"):
            state.prepare_queue({}, [{"uri": stream, "trackId": "track-no-home-url"}])
        with self.assertRaises(ValueError):
            state.prepare_queue({}, [
                {"uri": stream, "trackId": "track-0", "rendererUri": direct},
                {"uri": stream, "trackId": "track-1", "rendererUri": "http://music.test/wrong-path"},
            ])
        self.assertFalse(hasattr(state, "proxy_sources"))
        self.assertEqual(state.current_track_id("missing", direct), None)

    def test_pairing_is_required_even_with_a_trusted_origin(self):
        handler = bridge.Handler.__new__(bridge.Handler)
        handler.client_address = ("127.0.0.1", 12345)
        handler.headers = {"Host": "bridge.example.ts.net", "Origin": "https://hildgyorgy.github.io"}
        handler.path = "/renderers"
        replies = []
        handler.send_json = lambda status, payload: replies.append(status)
        with patch.object(bridge.STATE, "refresh", return_value=[]) as refresh:
            handler.do_GET()
            refresh.assert_not_called()
            handler.headers["Authorization"] = "Bearer test-pairing-code"
            handler.do_GET()
            refresh.assert_called_once()
        self.assertEqual(replies, [401, 200])

    def test_bridge_has_no_renderer_audio_proxy_route(self):
        handler = bridge.Handler.__new__(bridge.Handler)
        handler.client_address = ("127.0.0.1", 12345)
        handler.headers = {**self.control_headers, "Origin": "http://127.0.0.1:9181"}
        handler.path = "/proxy/audio"
        replies = []
        handler.send_json = lambda status, payload: replies.append((status, payload))
        with patch.object(bridge, "STATE", bridge.BridgeState()):
            handler.do_GET()
        self.assertEqual(replies, [(404, {"error": "not found"})])

    def test_renderer_description_response_is_size_limited(self):
        response = io.BytesIO(b"x" * (bridge.MAX_RENDERER_RESPONSE + 1))
        response.headers = {}
        with self.assertRaisesRegex(ValueError, "too large"):
            bridge.bounded_read(response)

    def test_bridge_bounds_slow_headers_and_concurrent_clients(self):
        server = bridge.BoundedThreadingHTTPServer(("127.0.0.1", 0), bridge.Handler, max_workers=1)
        thread = threading.Thread(target=server.serve_forever, kwargs={"poll_interval": 0.01}, daemon=True)
        thread.start()
        first = None
        second = None
        try:
            with patch.object(bridge, "CLIENT_IO_TIMEOUT_SECONDS", 0.15):
                first = socket.create_connection(server.server_address, timeout=1)
                time.sleep(0.03)
                second = socket.create_connection(server.server_address, timeout=1)
                self.assertEqual(second.recv(1), b"")
                self.assertEqual(first.recv(1), b"")
        finally:
            if second:
                second.close()
            if first:
                first.close()
            server.shutdown()
            thread.join(1)
            server.server_close()

    def test_static_site_has_csp_and_referrer_headers(self):
        with tempfile.TemporaryDirectory() as folder:
            Path(folder, "index.html").write_text("<main>fixture</main>", encoding="utf-8")
            Path(folder, "generate_library.py").write_text("# fixture\n", encoding="utf-8")
            server = bridge.BoundedThreadingHTTPServer(("127.0.0.1", 0), bridge.Handler)
            thread = threading.Thread(target=server.serve_forever, kwargs={"poll_interval": 0.01}, daemon=True)
            thread.start()
            try:
                with patch.object(bridge, "SITE_ROOT", Path(folder).resolve()):
                    conn = HTTPConnection("127.0.0.1", server.server_port, timeout=1)
                    conn.request("GET", "/", headers={"Host": "127.0.0.1:9181"})
                    response = conn.getresponse()
                    self.assertEqual(response.status, 200)
                    self.assertEqual(response.getheader("Content-Security-Policy"), "frame-ancestors 'none'")
                    self.assertEqual(response.getheader("Referrer-Policy"), "no-referrer")
                    self.assertEqual(response.read(), b"<main>fixture</main>")
                    conn.request("GET", "/generate_library.py", headers={"Host": "127.0.0.1:9181"})
                    response = conn.getresponse()
                    self.assertEqual(response.status, 200)
                    self.assertEqual(response.read(), b"# fixture\n")
                    conn.close()
            finally:
                server.shutdown()
                thread.join(1)
                server.server_close()

    def test_private_renderer_addresses(self):
        for value in ("192.168.0.185", "10.2.3.4", "172.16.2.3"):
            self.assertIsNotNone(bridge.private_lan_address(value))
        for value in ("127.0.0.1", "8.8.8.8", "not-an-ip"):
            self.assertIsNone(bridge.private_lan_address(value))

    @patch.object(bridge.subprocess, "run")
    def test_deep_search_stays_on_local_subnet(self, run):
        run.return_value = SimpleNamespace(
            stdout="en1: flags=...\n\tinet 192.168.0.184 netmask 0xffffff00 broadcast 192.168.0.255\n")
        hosts = bridge.mac_subnet_candidates("en1")
        self.assertEqual(len(hosts), 253)
        self.assertIn("192.168.0.185", hosts)
        self.assertNotIn("192.168.0.184", hosts)
        self.assertNotIn("192.168.1.1", hosts)

    @patch.object(bridge.subprocess, "run")
    def test_wide_subnet_is_capped_to_24(self, run):
        run.return_value = SimpleNamespace(
            stdout="inet 10.2.3.4 netmask 0xfffff000 broadcast 10.2.15.255\n")
        hosts = bridge.mac_subnet_candidates("en1")
        self.assertEqual(len(hosts), 253)
        self.assertIn("10.2.3.5", hosts)
        self.assertNotIn("10.2.4.1", hosts)

    def test_control_rejects_unexpected_host(self):
        handler = bridge.Handler.__new__(bridge.Handler)
        handler.client_address = ("127.0.0.1", 12345)
        handler.headers = {"Host": "evil.example:9181"}
        self.assertFalse(handler.allow_control_request())
        handler.headers = {"Host": "127.0.0.1:9181"}
        self.assertTrue(handler.allow_control_request())
        handler.headers = {
            "Host": "mac.tail123.ts.net",
            "Origin": "https://hildgyorgy.github.io",
        }
        self.assertTrue(handler.allow_control_request())

    def test_seek_clock_carries_minutes_into_hours(self):
        self.assertEqual(bridge.upnp_clock(4500), "1:15:00")
        self.assertEqual(bridge.upnp_clock(-10), "0:00:00")

    def test_queue_request_sends_direct_renderer_streams(self):
        state = bridge.BridgeState()
        renderer = {"id": "test"}
        state.renderers["test"] = renderer
        items = [{"uri": f"https://music.example.test/prefix/rest/stream.view?id={index}",
                  "rendererUri": f"http://music.test/rest/stream.view?id={index}", "trackId": f"track-{index}",
                  "title": "A & B"} for index in range(3)]
        handler = bridge.Handler.__new__(bridge.Handler)
        handler.client_address = ("127.0.0.1", 12345)
        handler.headers = self.control_headers
        handler.path = "/renderers/test/queue"
        handler.read_json = lambda: {"items": items}
        replies = []
        handler.send_json = lambda status, payload: replies.append((status, payload))

        with patch.object(bridge, "STATE", state), \
             patch.object(bridge, "local_address_for", return_value="192.168.0.185"), \
             patch.object(bridge, "soap_call") as write:
            handler.do_POST()
            self.assertEqual(replies, [(200, {"ok": True})])
            queued = state.queue["test"]
            self.assertEqual([item["trackId"] for item in queued], ["track-0", "track-1", "track-2"])
            self.assertFalse(hasattr(state, "proxy_sources"))
            self.assertEqual([item["uri"] for item in queued], [item["rendererUri"] for item in items])
            self.assertIn("<dc:title>A &amp; B</dc:title>", queued[0]["metadata"])
            self.assertEqual(write.call_args_list, [
                call(renderer, "SetAVTransportURI", [
                    ("InstanceID", 0), ("CurrentURI", queued[0]["uri"]), ("CurrentURIMetaData", queued[0]["metadata"])]),
                call(renderer, "SetNextAVTransportURI", [
                    ("InstanceID", 0), ("NextURI", queued[1]["uri"]), ("NextURIMetaData", queued[1]["metadata"])]),
            ])
            handler.path = "/renderers/test/state"
            with patch.object(bridge, "soap_text", side_effect=[{}, {}, {"CurrentURI": queued[1]["uri"]}]):
                handler.do_GET()
            self.assertEqual(replies[-1], (200, {"trackId": "track-1"}))

    def test_queue_prepares_next_once_and_can_resume_final_track(self):
        state = bridge.BridgeState()
        renderer = {"id": "test"}
        items = [{"uri": f"http://renderer.test/{index}"} for index in range(3)]
        state.queue["test"] = items
        state.last_current["test"] = items[0]["uri"]
        state.last_next["test"] = items[1]["uri"]
        current = items[1]["uri"]
        transport = "PLAYING"

        def read(_renderer, action, *_args):
            if action == "GetMediaInfo":
                return {"CurrentURI": current}
            return {"CurrentTransportState": transport}

        with patch.object(bridge, "STATE", state), \
             patch.object(bridge, "soap_text", side_effect=read), \
             patch.object(bridge, "soap_call") as write:
            bridge.poll_renderer_queue(renderer, items)
            bridge.poll_renderer_queue(renderer, items)
            current = items[2]["uri"]
            transport = "TRANSITIONING"
            bridge.poll_renderer_queue(renderer, items)
            transport = "STOPPED"
            bridge.poll_renderer_queue(renderer, items)
            bridge.poll_renderer_queue(renderer, items)
            self.assertEqual(write.call_args_list, [
                call(renderer, "SetNextAVTransportURI", [
                    ("InstanceID", 0), ("NextURI", items[2]["uri"]), ("NextURIMetaData", "")]),
                call(renderer, "Play", [("InstanceID", 0), ("Speed", 1)]),
            ])

    def test_queue_falls_back_when_renderer_rejects_set_next(self):
        state = bridge.BridgeState()
        renderer = {"id": "test"}
        items = [{"uri": "http://renderer.test/one", "metadata": "one"},
                 {"uri": "http://renderer.test/two", "metadata": "two"}]
        state.queue["test"] = items
        state.last_current["test"] = items[0]["uri"]
        current = [items[0]["uri"]]
        calls = []

        def soap(renderer_arg, action, arguments=()):
            calls.append((action, arguments))
            if action == "SetNextAVTransportURI":
                fault = b"<Fault><errorCode>401</errorCode></Fault>"
                raise bridge.urllib.error.HTTPError("http://renderer.test", 500, "UPnP fault", {}, io.BytesIO(fault))
            if action == "SetAVTransportURI":
                current[0] = dict(arguments)["CurrentURI"]
            return None

        def read_text(renderer_arg, action, arguments=(), names=()):
            values = {
                "GetMediaInfo": {"CurrentURI": current[0]},
                "GetTransportInfo": {"CurrentTransportState": "STOPPED"},
                "GetPositionInfo": {"RelTime": "0:00:29", "TrackDuration": "0:00:30"},
            }[action]
            return {name: values.get(name, "") for name in names}

        with patch.object(bridge, "STATE", state), \
             patch.object(bridge, "soap_call", side_effect=soap), \
             patch.object(bridge, "soap_text", side_effect=read_text):
            bridge.poll_renderer_queue(renderer, items)
            self.assertIn("test", state.set_next_unsupported)
            self.assertEqual(current[0], items[1]["uri"])
            self.assertEqual([action for action, _ in calls], [
                "SetNextAVTransportURI", "SetAVTransportURI", "Play",
            ])
            bridge.poll_renderer_queue(renderer, items)
            self.assertEqual(sum(action == "SetNextAVTransportURI" for action, _ in calls), 1)

    def test_queue_reports_disallowed_navidrome_address_without_echoing_url(self):
        state = bridge.BridgeState()
        state.renderers["test"] = {"id": "test"}
        handler = bridge.Handler.__new__(bridge.Handler)
        handler.client_address = ("127.0.0.1", 12345)
        handler.headers = self.control_headers
        handler.path = "/renderers/test/queue"
        stream_url = "https://private.example/rest/stream.view?token=secret"
        handler.read_json = lambda: {"items": [{"trackId": "track-1", "uri": stream_url}]}
        replies = []
        handler.send_json = lambda status, payload: replies.append((status, payload))
        with patch.object(bridge, "STATE", state):
            handler.do_POST()
        self.assertEqual(replies[0][0], 400)
        self.assertIn("Configure Navidrome URLs", replies[0][1]["error"])
        self.assertNotIn(stream_url, replies[0][1]["error"])

    def test_transient_set_next_failure_is_retried(self):
        state = bridge.BridgeState()
        renderer = {"id": "test"}
        items = [{"uri": "http://renderer.test/one"}, {"uri": "http://renderer.test/two"}]
        state.queue["test"] = items
        state.last_current["test"] = items[0]["uri"]
        attempts = []

        def read_text(_renderer, action, _arguments=(), names=()):
            values = {"GetMediaInfo": {"CurrentURI": items[0]["uri"]},
                      "GetTransportInfo": {"CurrentTransportState": "PLAYING"}}[action]
            return {name: values.get(name, "") for name in names}

        def call(_renderer, action, _arguments=()):
            if action == "SetNextAVTransportURI":
                attempts.append(action)
                if len(attempts) == 1:
                    raise OSError("temporary network failure")

        with patch.object(bridge, "STATE", state), \
             patch.object(bridge, "soap_call", side_effect=call), \
             patch.object(bridge, "soap_text", side_effect=read_text):
            bridge.poll_renderer_queue(renderer, items)
            bridge.poll_renderer_queue(renderer, items)
        self.assertEqual(len(attempts), 2)
        self.assertNotIn("test", state.set_next_unsupported)

    def test_stopped_queue_ignores_stale_poll(self):
        state = bridge.BridgeState()
        renderer = {"id": "test"}
        items = [{"uri": "http://renderer.test/track"}]
        state.queue["test"] = items
        state.renderers["test"] = renderer
        handler = bridge.Handler.__new__(bridge.Handler)
        handler.client_address = ("127.0.0.1", 12345)
        handler.headers = self.control_headers
        handler.path = "/renderers/test/stop"
        handler.read_json = lambda: {}
        handler.send_json = lambda status, _payload: self.assertEqual(status, 200)
        with patch.object(bridge, "STATE", state), \
             patch.object(bridge, "soap_call") as write, patch.object(bridge, "soap_text") as read:
            handler.do_POST()
            bridge.poll_renderer_queue(renderer, items)
            write.assert_called_once_with(renderer, "Stop", [("InstanceID", 0)])
            read.assert_not_called()

    def test_renderer_volume_service_and_device_range(self):
        description = b'''<root><device><UDN>uuid:speaker</UDN><serviceList>
          <service><serviceType>urn:schemas-upnp-org:service:AVTransport:1</serviceType>
            <controlURL>/transport</controlURL></service>
          <service><serviceType>urn:schemas-upnp-org:service:RenderingControl:2</serviceType>
            <controlURL>/rendering</controlURL><SCPDURL>/rendering.xml</SCPDURL></service>
        </serviceList></device></root>'''
        scpd = b'''<scpd><serviceStateTable><stateVariable><name>Volume</name>
          <allowedValueRange><minimum>0</minimum><maximum>80</maximum></allowedValueRange>
        </stateVariable></serviceStateTable></scpd>'''
        with patch.object(bridge.RENDERER_OPENER, "open", return_value=io.BytesIO(description)):
            renderer = bridge.renderer_from_description("http://192.168.0.185/device.xml")
        self.assertEqual(renderer["renderingControlUrl"], "http://192.168.0.185/rendering")
        self.assertEqual(renderer["renderingControlScpdUrl"], "http://192.168.0.185/rendering.xml")
        with patch.object(bridge.RENDERER_OPENER, "open", return_value=io.BytesIO(scpd)):
            self.assertEqual(bridge.volume_range(renderer), (0, 80))

    def test_renderer_description_rejects_non_lan_and_cross_origin_services(self):
        for location in ("file:///etc/passwd", "data:text/xml,hi", "http://203.0.113.8/device.xml"):
            with self.subTest(location=location), self.assertRaises(ValueError):
                bridge.renderer_from_description(location, "192.168.0.185")

        description = b'''<root><device><UDN>uuid:evil</UDN><serviceList>
          <service><serviceType>urn:schemas-upnp-org:service:AVTransport:1</serviceType>
            <controlURL>http://127.0.0.1:8001/admin</controlURL></service>
        </serviceList></device></root>'''
        with patch.object(bridge.RENDERER_OPENER, "open", return_value=io.BytesIO(description)):
            with self.assertRaises(ValueError):
                bridge.renderer_from_description("http://192.168.0.185/device.xml", "192.168.0.185")

    def test_ssdp_description_must_match_replying_private_address(self):
        description = b'''<root><device><UDN>uuid:real</UDN><serviceList>
          <service><serviceType>urn:schemas-upnp-org:service:AVTransport:1</serviceType>
            <controlURL>/transport</controlURL></service>
        </serviceList></device></root>'''
        with patch.object(bridge.RENDERER_OPENER, "open", return_value=io.BytesIO(description)):
            with self.assertRaisesRegex(ValueError, "did not match"):
                bridge.renderer_from_description("http://192.168.0.185/device.xml", "192.168.0.186")

    def test_same_scan_ambiguous_udn_requires_a_reachable_known_address(self):
        uid = "uuid:speaker"
        first, second = "192.168.0.185", "192.168.0.186"
        old = {"id": uid, "address": first}

        def describe(_location, address):
            return {"id": uid, "address": address}

        for addresses in ((first, second), (second, first)):
            items = [{"location": address, "address": address} for address in addresses]
            for known, reachable, expected in ((None, False, []), (old, True, [old]), (old, False, [])):
                with self.subTest(addresses=addresses, known=known, reachable=reachable):
                    state = bridge.BridgeState()
                    if known:
                        state.renderers[uid] = known
                    with patch.object(bridge, "discover", return_value=items), \
                         patch.object(bridge, "renderer_from_description", side_effect=describe), \
                         patch.object(bridge, "renderer_still_owns_address", return_value=reachable):
                        self.assertEqual(state.refresh(), expected)

    def test_same_udn_does_not_replace_a_still_reachable_renderer(self):
        state = bridge.BridgeState()
        old = {"id": "uuid:speaker", "address": "192.168.0.185", "descriptionUrl": "http://192.168.0.185/device.xml"}
        new = {"id": "uuid:speaker", "address": "192.168.0.186", "descriptionUrl": "http://192.168.0.186/device.xml"}
        state.renderers[old["id"]] = old
        with patch.object(bridge, "discover", return_value=[{"location": new["descriptionUrl"], "address": new["address"]}]), \
             patch.object(bridge, "renderer_from_description", return_value=new), \
             patch.object(bridge, "renderer_still_owns_address", return_value=True):
            self.assertEqual(state.refresh(), [old])
            self.assertEqual(state.renderers[old["id"]]["address"], old["address"])

    def test_same_udn_can_move_after_the_previous_address_stops_answering(self):
        state = bridge.BridgeState()
        old = {"id": "uuid:speaker", "address": "192.168.0.185", "descriptionUrl": "http://192.168.0.185/device.xml"}
        new = {"id": "uuid:speaker", "address": "192.168.0.186", "descriptionUrl": "http://192.168.0.186/device.xml"}
        state.renderers[old["id"]] = old
        with patch.object(bridge, "discover", return_value=[{"location": new["descriptionUrl"], "address": new["address"]}]), \
             patch.object(bridge, "renderer_from_description", return_value=new), \
             patch.object(bridge, "renderer_still_owns_address", return_value=False):
            self.assertEqual(state.refresh(), [new])
            self.assertEqual(state.renderers[old["id"]]["address"], new["address"])

    def test_volume_uses_rendering_control_and_rejects_out_of_range_values(self):
        renderer = {"id": "uuid:speaker", "serviceType": "urn:schemas-upnp-org:service:AVTransport:1",
                    "controlUrl": "http://192.168.0.185/transport",
                    "renderingControlServiceType": "urn:schemas-upnp-org:service:RenderingControl:2",
                    "renderingControlUrl": "http://192.168.0.185/rendering"}
        handler = bridge.Handler.__new__(bridge.Handler)
        handler.client_address = ("127.0.0.1", 12345)
        handler.headers = self.control_headers
        handler.path = "/renderers/uuid%3Aspeaker/volume"
        replies = []
        handler.send_json = lambda status, payload: replies.append((status, payload))
        handler.read_json = lambda: {"volume": 32}
        with patch.object(bridge.STATE, "get", return_value=renderer), \
             patch.object(bridge.STATE, "volume_range", return_value=(0, 80)), \
             patch.object(bridge, "soap_text", return_value={"CurrentVolume": "30"}) as read, \
             patch.object(bridge, "soap_call") as write:
            handler.do_GET()
            self.assertEqual(replies[-1], (200, {"volume": 30, "min": 0, "max": 80}))
            self.assertEqual(read.call_args.args[0]["serviceType"], renderer["renderingControlServiceType"])
            handler.do_POST()
            self.assertEqual(replies[-1], (200, {"volume": 32, "min": 0, "max": 80}))
            self.assertEqual(write.call_args.args[1], "SetVolume")
            self.assertIn(("DesiredVolume", 32), write.call_args.args[2])
            handler.read_json = lambda: {"volume": 81}
            handler.do_POST()
            self.assertEqual(replies[-1][0], 400)
            self.assertEqual(write.call_count, 1)


if __name__ == "__main__":
    unittest.main()
