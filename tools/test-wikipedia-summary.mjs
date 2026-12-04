import assert from "node:assert/strict";
import { fetchWikipediaSummary } from "../assets/js/services/api.js";

const requests = [];
globalThis.fetch = async (input) => {
  const url = new URL(input);
  requests.push(url.href);
  return {
    ok: true,
    json: async () => url.hostname === "www.wikidata.org"
      ? { entities: {
          Q42: { sitelinks: { enwiki: { title: "Test artist / ensemble" } } },
          Q43: { sitelinks: { enwiki: { title: "Another artist" } } },
        } }
      : { extract: url.pathname.endsWith("/Another_artist") ? { text: "Wrong shape" } : "Biography" },
  };
};

for (const url of [
  "https://another.example/wiki/Q42",
  "https://www.wikidata.org.example/wiki/Q42",
  "https://www.wikidata.org/wiki/P42",
  "https://www.wikidata.org/other/Q42",
  "https://www.wikidata.org/wiki/Q42%20extra",
]) {
  assert.equal(await fetchWikipediaSummary(url), null);
}
assert.deepEqual(requests, []);

const wiki = await fetchWikipediaSummary("http://www.wikidata.org/entity/Q42");
assert.equal(wiki.extract, "Biography");
assert.equal(wiki.url, "https://en.wikipedia.org/wiki/Test_artist_%2F_ensemble");
assert.deepEqual(requests, [
  "https://www.wikidata.org/wiki/Special:EntityData/Q42.json",
  "https://en.wikipedia.org/api/rest_v1/page/summary/Test_artist_%2F_ensemble",
]);
assert.equal(await fetchWikipediaSummary("https://wikidata.org/wiki/Q42/"), wiki);
assert.equal(requests.length, 2);

assert.equal((await fetchWikipediaSummary("https://www.wikidata.org/wiki/Q43")).extract, "");
console.log("Wikidata reference validation and Wikipedia summary regressions passed.");
