import assert from "node:assert/strict";
import { parsePerformersFromRecording, parseRecordingTechCredits } from "../assets/js/features/trackDetails.js";

const artist = (name) => ({ id: name, name });
const recording = { relations: [
  { type: "arranger", target_type: "artist", artist: artist("Recording arranger") },
  { type: "composer", target_type: "artist", artist: artist("Recording composer") },
  { type: "instrument arranger", target_type: "artist", attributes: ["bass"], artist: artist("Bass arranger") },
  { type: "instrument", target_type: "artist", attributes: ["bass"], artist: artist("Bass player") },
  { type: "vocal", target_type: "artist", attributes: ["soprano"], artist: artist("Singer") },
  { type: "recorded in", target_type: "area", area: { id: "2c1e0f2d-fb7e-41c4-8aa4-14518a6ea82a", name: "City" }, begin: "2020" },
  { type: "recorded at", target_type: "event", event: { id: "3c1e0f2d-fb7e-41c4-8aa4-14518a6ea82a", name: "Festival" }, begin: "2020-05-01" },
] };

const performers = parsePerformersFromRecording(recording);
assert.deepEqual(performers.map(({ role }) => role), ["bass", "soprano"]);
assert.ok(performers.find(({ role }) => role === "bass").artists.some(({ name }) => name === "Bass player"));
assert.ok(!performers.find(({ role }) => role === "bass").artists.some(({ name }) => name === "Bass arranger"));
const tech = parseRecordingTechCredits(recording);
const techRoles = tech.map(({ role }) => role);
assert.ok(techRoles.includes("arranger"));
assert.ok(techRoles.includes("composer"));
assert.ok(techRoles.includes("bass instrument arranger"));
assert.ok(!techRoles.includes("bass instrument"));
assert.ok(!techRoles.includes("vocal"));
const areaCredit = tech.find(({ role }) => role === "recorded in");
const eventCredit = tech.find(({ role }) => role === "recorded at");
assert.match(areaCredit.values[0], /musicbrainz\.org\/area\/2c1e0f2d/);
assert.match(areaCredit.values[0], /2020/);
assert.match(eventCredit.values[0], /musicbrainz\.org\/event\/3c1e0f2d/);
assert.match(eventCredit.values[0], /2020-05-01/);

console.log("Recording arranger and creator credits appear once; instrument attributes do not create vocal roles.");
