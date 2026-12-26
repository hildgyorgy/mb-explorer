import assert from "node:assert/strict";
import { getWorkHierarchyLines, loadRecordingWorks, renderTrackDetails } from "../assets/js/features/trackDetails.js";

const artistCredit = (id, name) => ({ "target-type": "artist", type: "composer", artist: { id, name }, "target-credit": `Credited ${name}` });
const firstId = "11111111-1111-4111-8111-111111111111";
const secondId = "22222222-2222-4222-8222-222222222222";
const firstWork = { id: firstId, title: "First movement", relations: [artistCredit("33333333-3333-4333-8333-333333333333", "Composer One")] };
const secondWork = { id: secondId, title: "Second movement", relations: [artistCredit("44444444-4444-4444-8444-444444444444", "Composer Two")] };
globalThis.fetch = async (input) => {
  const url = new URL(input);
  if (url.pathname.endsWith(`/${firstId}`)) {
    return { ok: true, json: async () => firstWork };
  }
  assert.ok(url.pathname.endsWith(`/${secondId}`));
  return { ok: false, status: 500, statusText: "Fixture failure", headers: { get() { return null; } } };
};

const result = await loadRecordingWorks({ relations: [
  { type: "performance", target_type: "work", work: { id: firstId, title: "First movement" }, attributes: ["partial"] },
  { type: "medley", target_type: "work", work: secondWork, attributes: ["medley"] },
] });
assert.equal(result.failed, true);
assert.equal(result.works.length, 2);
assert.equal(result.works[0].work.title, "First movement");
assert.equal(result.works[1].work.title, "Second movement");
const html = await renderTrackDetails({ relations: [] }, result.works);
assert.match(html, /First movement/);
assert.match(html, /Second movement/);
assert.match(html, /Credited Composer One/);
assert.match(html, /Credited Composer Two/);
assert.match(html, /work \(partial\)/);
assert.match(html, /work \(medley\)/);

const hierarchy = ["Suite", "Act", "Scene", "Part", "Movement"].map((title, index) => ({
  id: `${index + 1}`.padStart(8, "0") + "-1111-4111-8111-111111111111",
  title,
}));
globalThis.fetch = async (input) => {
  const id = new URL(input).pathname.split("/").at(-1);
  const index = hierarchy.findIndex((entry) => entry.id === id);
  if (index < 0) return { ok: false, status: 404, statusText: "Missing", headers: { get() { return null; } } };
  const preferred = hierarchy[index - 1];
  const alternate = { id: "99999999-1111-4111-8111-111111111111", title: "Alternate parent" };
  return { ok: true, json: async () => ({ ...hierarchy[index], relations: [
    ...(preferred ? [{ type: "parts", direction: "backward", target_type: "work", work: alternate }] : []),
    ...(preferred ? [{ type: "parts", direction: "backward", target_type: "work", work: preferred }] : []),
  ] }) };
};
const leaf = {
  ...hierarchy.at(-1),
  relations: [
    { type: "parts", direction: "backward", target_type: "work", work: hierarchy.at(-2) },
    { type: "parts", direction: "backward", target_type: "work", work: { id: "99999999-1111-4111-8111-111111111111", title: "Alternate parent" } },
  ],
};
assert.deepEqual(await getWorkHierarchyLines(leaf), hierarchy.map(({ title }) => title));

console.log("Recording work credits remain independent when one work lookup fails.");
