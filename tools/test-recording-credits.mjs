import assert from "node:assert/strict";
import { parsePerformersFromRecording, parseRecordingTechCredits, renderTrackDetails } from "../assets/js/features/trackDetails.js";

const artist = (name) => ({ id: name, name });
const recording = { relations: [
  { type: "arranger", target_type: "artist", artist: { id: "11111111-1111-4111-8111-111111111111", name: "Recording arranger" }, "target-credit": "Arranged by A. Name" },
  { type: "composer", target_type: "artist", artist: artist("Recording composer") },
  { type: "instrument arranger", target_type: "artist", attributes: ["bass"], artist: artist("Bass arranger") },
  { type: "instrument", target_type: "artist", attributes: ["bass"], "attribute-credits": { bass: "electric bass" }, artist: { id: "22222222-2222-4222-8222-222222222222", name: "Bass player" }, "target-credit": "The Bassist" },
  { type: "vocal", target_type: "artist", attributes: ["soprano"], artist: artist("Singer") },
  { type: "recorded in", target_type: "area", area: { id: "2c1e0f2d-fb7e-41c4-8aa4-14518a6ea82a", name: "City" }, begin: "2020" },
  { type: "recorded at", target_type: "event", event: { id: "3c1e0f2d-fb7e-41c4-8aa4-14518a6ea82a", name: "Festival" }, begin: "2020-05-01" },
] };

const performers = parsePerformersFromRecording(recording);
assert.deepEqual(performers.map(({ role }) => role), ["electric bass", "soprano"]);
assert.ok(performers.find(({ role }) => role === "electric bass").artists.some(({ name }) => name === "Bass player"));
assert.ok(!performers.find(({ role }) => role === "electric bass").artists.some(({ name }) => name === "Bass arranger"));
const tech = parseRecordingTechCredits(recording);
const techRoles = tech.map(({ role }) => role);
assert.ok(techRoles.includes("arranger"));
assert.ok(techRoles.includes("composer"));
assert.ok(techRoles.includes("bass instrument arranger"));
assert.ok(!techRoles.includes("electric bass instrument"));
assert.ok(!techRoles.includes("vocal"));
const areaCredit = tech.find(({ role }) => role === "recorded in");
const eventCredit = tech.find(({ role }) => role === "recorded at");
assert.match(areaCredit.values[0], /musicbrainz\.org\/area\/2c1e0f2d/);
assert.match(areaCredit.values[0], /2020/);
assert.match(eventCredit.values[0], /musicbrainz\.org\/event\/3c1e0f2d/);
assert.match(eventCredit.values[0], /2020-05-01/);
const html = await renderTrackDetails(recording, []);
assert.ok(html.includes('data-artist-id="22222222-2222-4222-8222-222222222222"'));
assert.ok(html.includes("The Bassist"));
assert.ok(html.includes("Arranged by A. Name"));
assert.ok(html.includes("electric bass"));

const noCredits = await renderTrackDetails({}, [], { showHeadings: true });
assert.deepEqual([...noCredits.matchAll(/<h3>(.*?)<\/h3>/g)].map(([, heading]) => heading),
  ["Performers", "Creators", "Tech Credits"]);
assert.equal((noCredits.match(/>N\/A</g) || []).length, 3);
assert.doesNotMatch(noCredits, /class="inst"/);

const noTechCredits = await renderTrackDetails({ relations: [recording.relations[3]] }, [], { showHeadings: true });
assert.match(noTechCredits, /class="inst">electric bass</);
assert.match(noTechCredits, /<h3>Tech Credits<\/h3>[\s\S]*?>N\/A</);
assert.doesNotMatch(noTechCredits, /class="inst">tech credits</);

const withoutHeadings = await renderTrackDetails({}, []);
assert.match(withoutHeadings, /class="inst">tech credits</);

console.log("Recording arranger and creator credits appear once; instrument attributes do not create vocal roles.");
