(function () {
  "use strict";

  var out = document.getElementById("out");
  var runButton = document.getElementById("run");
  var copyButton = document.getElementById("copy");
  var baseInput = document.getElementById("base");
  var lines = [];

  try { baseInput.value = localStorage.getItem("navidromeProbeUrl") || ""; } catch (e) { /* storage unavailable */ }

  function render() {
    out.textContent = "";
    lines.forEach(function (entry) {
      var span = document.createElement("span");
      span.className = entry.kind || "";
      span.textContent = entry.text + "\n";
      out.appendChild(span);
    });
  }

  function log(text, kind) {
    lines.push({ text: text, kind: kind || "" });
    render();
  }

  function pause(ms) { return new Promise(function (resolve) { setTimeout(resolve, ms); }); }

  function normalizeBase(value) {
    var url = new URL(value.trim());
    url.hash = "";
    url.search = "";
    return url.origin + url.pathname.replace(/\/+$/, "");
  }

  function pingQuery() {
    return new URLSearchParams({
      u: "connection-probe", t: "invalid", s: "probe",
      v: "1.16.1", c: "ConnectionProbe", f: "json"
    });
  }

  function timed(label, task) {
    var started = performance.now();
    var controller = new AbortController();
    var timer = setTimeout(function () { controller.abort(); }, 8000);
    return task(controller.signal).then(function (detail) {
      clearTimeout(timer);
      var ms = Math.round(performance.now() - started);
      log("PASS  " + label + " (" + ms + " ms)" + (detail ? "  " + detail : ""), "pass");
      return { label: label, ok: true };
    }, function (error) {
      clearTimeout(timer);
      var ms = Math.round(performance.now() - started);
      var reason = error && error.name === "AbortError" ? "timed out after 8 s"
        : (error && error.name ? error.name + ": " : "") + (error && error.message ? error.message : String(error));
      log("FAIL  " + label + " (" + ms + " ms)  " + reason, "fail");
      return { label: label, ok: false };
    });
  }

  function describeResponse(response) {
    return response.json().then(function (payload) {
      var body = payload && payload["subsonic-response"];
      return "HTTP " + response.status + ", Subsonic status " + (body && body.status) +
        (body && body.error ? " (code " + body.error.code + ")" : "");
    });
  }

  function tests(base) {
    var ping = base + "/rest/ping.view";
    return {
      control: function () {
        return timed("A. Control: cross-site GET to musicbrainz.org", function (signal) {
          return fetch("https://musicbrainz.org/ws/2/artist/5b11f4ce-a62d-471e-81fc-a69a8278c7da?fmt=json",
            { signal: signal, cache: "no-store" })
            .then(function (response) { return "HTTP " + response.status; });
        });
      },
      getCors: function (suffix) {
        return timed("B. GET ping, CORS readable" + (suffix || ""), function (signal) {
          return fetch(ping + "?" + pingQuery(), { method: "GET", credentials: "omit", cache: "no-store", signal: signal })
            .then(describeResponse);
        });
      },
      getNoCors: function (suffix) {
        return timed("C. GET ping, no-cors (network only)" + (suffix || ""), function (signal) {
          return fetch(ping + "?" + pingQuery(), { method: "GET", mode: "no-cors", credentials: "omit", cache: "no-store", signal: signal })
            .then(function (response) { return "response type " + response.type; });
        });
      },
      postCors: function () {
        return timed("D. POST ping, CORS readable (what the Explorer sends)", function (signal) {
          return fetch(ping, {
            method: "POST", credentials: "omit", cache: "no-store", signal: signal,
            headers: { "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8", "Accept": "application/json" },
            body: pingQuery()
          }).then(describeResponse);
        });
      }
    };
  }

  function verdict(results) {
    var byKey = {};
    results.forEach(function (r) { byKey[r.key] = r.ok; });
    log("");
    log("Reading the results");
    if (byKey.control === false) {
      log("The control request failed too, so this browser is blocking cross-site requests in general (or there is no connection). Check the network first.");
      return;
    }
    if (byKey.getCors && byKey.postCors) {
      log("Cross-site GET and POST both work here. The Explorer should connect from this browser and network.");
    } else if (byKey.getNoCors === false) {
      log("The control works but the request to your server does not reach it at all (no-cors fails). That points to the network path or a relay in this browser, not to CORS or the request method. If this browser works with Private Relay off, Private Relay is the cause.");
    } else if (byKey.getNoCors && !byKey.getCors) {
      log("The server is reachable but the answer is not readable by this page. That points to missing or blocked CORS headers.");
    } else if (byKey.getCors && !byKey.postCors) {
      log("GET works but POST fails. That points to something specific to POST requests.");
    } else {
      log("Mixed results. Copy them and compare with a run in a browser that works.");
    }
    if (byKey.getNoCors2 === true && byKey.getNoCors === false) {
      log("The first attempt failed but the repeat passed. The connection may need a warm-up, so a retry in the Explorer could help.");
    }
  }

  function run() {
    var base;
    try { base = normalizeBase(baseInput.value); }
    catch (e) {
      lines = [];
      log("That is not a valid URL. Use the full address, for example https://host.tailnet.ts.net", "fail");
      return;
    }
    if (!/^https:/i.test(base)) {
      lines = [];
      log("Use the HTTPS address. A plain http address is blocked by the browser on an HTTPS page.", "fail");
      return;
    }
    try { localStorage.setItem("navidromeProbeUrl", baseInput.value.trim()); } catch (e) { /* ignore */ }

    runButton.disabled = true;
    copyButton.disabled = true;
    lines = [];
    log("Page origin: " + location.origin);
    log("Browser: " + navigator.userAgent);
    log("Server: " + base);
    log("Time: " + new Date().toISOString());
    log("");

    var t = tests(base);
    var results = [];
    function step(key, promise) {
      return promise.then(function (r) { results.push({ key: key, ok: r.ok }); });
    }

    step("control", t.control())
      .then(function () { return step("getCors", t.getCors()); })
      .then(function () { return step("getNoCors", t.getNoCors()); })
      .then(function () { return step("postCors", t.postCors()); })
      .then(function () { return pause(1500); })
      .then(function () { return step("getNoCors2", t.getNoCors(" (repeat)")); })
      .then(function () { verdict(results); })
      .then(function () {
        runButton.disabled = false;
        copyButton.disabled = false;
        runButton.textContent = "Run again";
      });
  }

  function copyResults() {
    var text = lines.map(function (entry) { return entry.text; }).join("\n");
    var done = function () { copyButton.textContent = "Copied"; setTimeout(function () { copyButton.textContent = "Copy results"; }, 1500); };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done, function () { selectOutput(); });
    } else {
      selectOutput();
    }
  }

  function selectOutput() {
    var range = document.createRange();
    range.selectNodeContents(out);
    var selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
  }

  runButton.addEventListener("click", run);
  copyButton.addEventListener("click", copyResults);
})();
