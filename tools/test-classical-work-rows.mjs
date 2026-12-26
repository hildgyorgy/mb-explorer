import assert from "node:assert/strict";
import { renderTracksView } from "../assets/js/ui/render.js";

const tracks = [
  ["Concerto: I. Allegro", "Edvard Grieg"],
  ["Concerto: II. Adagio"],
  ["Suite: I. Prelude", "Edvard Grieg"],
  ["Sonata: Andante", "Robert Schumann"],
  ["Sonata: Finale"],
  ["Standalone work", "Other Composer"],
].map(([title, composer], i) => ({
  title,
  _i: i,
  pos: i + 1,
  rec: {
    id: `recording-${i}`,
    relations: composer ? [{
      "target-type": "work",
      work: {
        relations: [{
          "target-type": "artist",
          type: "composer",
          artist: { id: composer, name: composer },
        }],
      },
    }] : [],
  },
}));

const html = renderTracksView([{ tracks }, { tracks: tracks.slice(0, 2) }]);
const composerRows = [...html.matchAll(/class="composer-cell">([^<]+)<\/td><\/tr>\s*<tr class="work-row">\s*<td colspan="3" class="work-cell">([^<]+)<\/td>/g)]
  .map(([, composer, work]) => [composer, work]);

assert.deepEqual(composerRows, [
  ["Edvard Grieg", "Concerto"],
  ["Robert Schumann", "Sonata"],
  ["Edvard Grieg", "Concerto"],
]);
assert.equal([...html.matchAll(/class="composer-row"/g)].length, composerRows.length);

const composerTrack = (title, workId, composer = "") => ({
  title,
  pos: 1,
  rec: { id: workId, relations: [{
    "target-type": "work",
    work: {
      id: workId,
      relations: composer ? [{
        "target-type": "artist",
        type: "composer",
        artist: { id: composer, name: composer },
      }] : [],
    },
  }] },
});
const unrelated = { title: "Unrelated encore", pos: 3, rec: { id: "recording-c", relations: [] } };
const mixedHtml = renderTracksView([{ tracks: [
  composerTrack("Sonata: I. Allegro", "work-a", "Haydn"),
  composerTrack("Sonata: I. Allegro", "work-b", "Mozart"),
  unrelated,
  composerTrack("Partita: I. Prelude", "work-d"),
] }]);
assert.match(mixedHtml, /class="composer-cell">Haydn<\/td><\/tr>\s*<tr class="work-row">/);
assert.match(mixedHtml, /class="composer-cell">Mozart<\/td><\/tr>\s*<tr class="work-row">/);
assert.match(mixedHtml, /class="composer-cell">Composer uncredited<\/td><\/tr>\s*<tr class="work-row">/);
assert.match(mixedHtml, /class="track group-break"[^>]*>\s*<td class="num">3<\/td>/);
console.log("Classical work headings render from release credits above the matching groups.");
