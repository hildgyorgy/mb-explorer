import io
import sys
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

    def test_proxy_rejects_non_http_sources(self):
        state = bridge.BridgeState()
        for uri in ("file:///etc/passwd", "ftp://example.test/music"):
            with self.assertRaises(ValueError):
                state.prepare_queue({}, [{"uri": uri, "trackId": "track-0"}])

    def test_queue_checks_direct_endpoint_before_registering_proxy_sources(self):
        state = bridge.BridgeState()
        stream = "https://music.example.test/prefix/rest/stream.view?id=fixture"
        with patch.object(bridge, "local_address_for", return_value="192.168.0.185"):
            with self.assertRaises(ValueError):
                state.prepare_queue({}, [
                    {"uri": stream, "trackId": "track-0"},
                    {"uri": stream, "trackId": "track-1", "rendererUri": "http://music.test/wrong-path"},
                ])
        self.assertFalse(state.proxy_sources)
        direct = "http://music.test/rest/stream.view?id=fixture"
        items, sources = state.prepare_queue({}, [
            {"uri": stream, "trackId": "track-0", "rendererUri": direct},
        ])
        self.assertEqual(items[0]["uri"], direct)
        self.assertEqual(state.current_track_id("missing", direct), None)
        self.assertFalse(sources)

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

    def test_audio_proxy_preserves_range_and_blocks_redirects(self):
        requests = []

        class NavidromeFixture(bridge.BaseHTTPRequestHandler):
            def log_message(self, *_):
                pass

            def do_GET(self):
                requests.append((self.command, self.path, self.headers.get("Range")))
                if self.path.endswith("?id=redirect"):
                    self.send_response(302)
                    self.send_header("Location", "/another-endpoint")
                    self.end_headers()
                    return
                self.send_response(206)
                self.send_header("Content-Type", "audio/flac")
                self.send_header("Content-Range", "bytes 0-3/8")
                self.send_header("Content-Length", "4")
                self.end_headers()
                if self.command == "GET":
                    self.wfile.write(b"fLaC")

            do_HEAD = do_GET

        def start_server(handler_type):
            server = bridge.ThreadingHTTPServer(("127.0.0.1", 0), handler_type)
            thread = threading.Thread(target=server.serve_forever, kwargs={"poll_interval": 0.01}, daemon=True)
            thread.start()
            self.addCleanup(server.server_close)
            self.addCleanup(thread.join)
            self.addCleanup(server.shutdown)
            return server.server_port

        upstream = f"http://127.0.0.1:{start_server(NavidromeFixture)}"
        proxy = start_server(bridge.Handler)
        state = bridge.BridgeState()
        state.register_proxy_sources({
            "audio": (upstream + "/rest/stream.view?id=audio", time.monotonic()),
            "redirect": (upstream + "/rest/stream.view?id=redirect", time.monotonic()),
        })
        with patch.object(bridge, "STATE", state), \
             patch.object(bridge, "ALLOWED_STREAMS", bridge.configured_streams(upstream)):
            conn = HTTPConnection("127.0.0.1", proxy, timeout=2)
            try:
                conn.request("OPTIONS", "/renderers", headers={
                    "Host": "bridge.example.ts.net",
                    "Origin": "https://hildgyorgy.github.io",
                    "Access-Control-Request-Method": "GET",
                    "Access-Control-Request-Headers": "authorization",
                })
                response = conn.getresponse()
                self.assertEqual(response.status, 204)
                self.assertEqual(response.getheader("Access-Control-Allow-Origin"),
                                 "https://hildgyorgy.github.io")
                self.assertIn("Authorization", response.getheader("Access-Control-Allow-Headers"))
                response.read()
            finally:
                conn.close()
            for method in ("HEAD", "GET"):
                with self.subTest(method=method):
                    conn = HTTPConnection("127.0.0.1", proxy, timeout=2)
                    try:
                        conn.request(method, "/proxy/audio", headers={"Range": "bytes=0-3"})
                        response = conn.getresponse()
                        self.assertEqual(response.status, 206)
                        self.assertEqual(response.getheader("Content-Range"), "bytes 0-3/8")
                        self.assertEqual(response.read(), b"fLaC" if method == "GET" else b"")
                    finally:
                        conn.close()
            conn = HTTPConnection("127.0.0.1", proxy, timeout=2)
            try:
                conn.request("GET", "/proxy/redirect")
                response = conn.getresponse()
                self.assertEqual(response.status, 502)
                self.assertIsNone(response.getheader("Location"))
                response.read()
            finally:
                conn.close()
        self.assertEqual(requests, [
            ("HEAD", "/rest/stream.view?id=audio", "bytes=0-3"),
            ("GET", "/rest/stream.view?id=audio", "bytes=0-3"),
            ("GET", "/rest/stream.view?id=redirect", None),
        ])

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

    def test_discovery_does_not_block_audio_proxy(self):
        state = bridge.BridgeState()
        state.proxy_sources["stream"] = ("http://example.test/audio", time.monotonic())
        scanning = threading.Event()
        release_scan = threading.Event()
        result = []

        def slow_discovery():
            scanning.set()
            release_scan.wait(2)
            return []

        with patch.object(bridge, "discover", side_effect=slow_discovery):
            scan_thread = threading.Thread(target=state.refresh)
            scan_thread.start()
            self.assertTrue(scanning.wait(1))
            proxy_thread = threading.Thread(
                target=lambda: result.append(state.proxy_source("stream")))
            proxy_thread.start()
            proxy_thread.join(0.2)
            proxy_was_blocked = proxy_thread.is_alive()
            release_scan.set()
            scan_thread.join(2)
            proxy_thread.join(2)
        self.assertFalse(proxy_was_blocked)
        self.assertEqual(result, ["http://example.test/audio"])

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

    def test_queue_request_registers_all_items_for_bridge_playback(self):
        state = bridge.BridgeState()
        renderer = {"id": "test"}
        state.renderers["test"] = renderer
        items = [{"uri": f"http://music.test/rest/stream.view?id={index}", "trackId": f"track-{index}",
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
            self.assertEqual([state.proxy_source(item["uri"].rsplit("/", 1)[-1]) for item in queued],
                             [item["uri"] for item in items])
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
        with patch.object(bridge.urllib.request, "urlopen", return_value=io.BytesIO(description)):
            renderer = bridge.renderer_from_description("http://192.168.0.185/device.xml")
        self.assertEqual(renderer["renderingControlUrl"], "http://192.168.0.185/rendering")
        self.assertEqual(renderer["renderingControlScpdUrl"], "http://192.168.0.185/rendering.xml")
        with patch.object(bridge.urllib.request, "urlopen", return_value=io.BytesIO(scpd)):
            self.assertEqual(bridge.volume_range(renderer), (0, 80))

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
