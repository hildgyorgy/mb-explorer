import assert from "node:assert/strict";
import { renderTracksView } from "../assets/js/ui/render.js";

const tracks = [
  ["Concerto: I. Allegro", "Edvard Grieg"],
  ["Concerto: II. Adagio"],
  ["Suite: I. Prelude", "Edvard Grieg"],
  ["Sonata: Andante", "Robert Schumann"],
  ["Sonata: Finale"],
  ["Standalone work, op. 7", "Other Composer"],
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
  ["Edvard Grieg", "Suite"],
  ["Robert Schumann", "Sonata"],
  ["Edvard Grieg", "Concerto"],
]);
assert.equal([...html.matchAll(/class="composer-row"/g)].length, composerRows.length + 1);

const composerTrack = (title, workId, composer = "", workType = null) => ({
  title,
  pos: 1,
  rec: { id: workId, relations: [{
    "target-type": "work",
    work: {
      id: workId,
      type: workType,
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

const concertos = ["Edvard Grieg", "Robert Schumann"].flatMap((composer, index) =>
  ["I. Allegro", "II. Adagio", "III. Finale"].map((movement, i) => ({
    ...composerTrack(`Piano Concerto in A minor, op. ${[16, 54][index]}: ${movement}`, `movement-${index}-${i}`, composer),
    artist: composer,
  })));
const concertHtml = renderTracksView([{ tracks: concertos }]);
assert.equal(concertHtml.match(/class="work-cell"/g).length, 2);
assert.equal(concertHtml.match(/class="composer-cell"/g).length, 2);
assert.equal(concertHtml.match(/class="trk-mov"/g).length, 6);
assert.doesNotMatch(concertHtml, /class="trk-artist"/);

const encoreHtml = renderTracksView([{ tracks: [...concertos,
  { ...composerTrack("Papillons, op. 2", "papillons", "Robert Schumann"), artist: "Robert Schumann" },
  { ...composerTrack("Ballade, op. 23", "ballade", "Chopin"), artist: "Chopin" },
] }]);
assert.equal(encoreHtml.match(/Robert Schumann/g).length, 1);
assert.doesNotMatch(encoreHtml, /class="trk-artist"/);
assert.match(encoreHtml, /class="composer-cell">Chopin<\/td><\/tr>\s*<tr class="track"/);

const jazzTracks = [
  { ...composerTrack("The More I Have You", "more", "Kurt Elling", "Song"), artist: "Kurt Elling" },
  { ...composerTrack("Man in the Air", "air", "Laurence Hobgood"), artist: "Kurt Elling" },
];
const jazzHtml = renderTracksView([{ tracks: jazzTracks }]);
assert.doesNotMatch(jazzHtml, /class="composer-row"/);
assert.equal(jazzHtml.match(/class="trk-artist">· Kurt Elling<\/span>/g).length, 2);

const mixedProgramHtml = renderTracksView([{ tracks: [
  composerTrack("Appassionata", "appassionata", "Beethoven", "Sonata"),
  ...concertos,
  ...jazzTracks,
  composerTrack("Remixes: I. Radio edit", "mix-a", "Producer"),
  composerTrack("Remixes: II. Club mix", "mix-b", "Producer"),
] }]);
assert.deepEqual(
  [...mixedProgramHtml.matchAll(/class="composer-cell">([^<]+)/g)].map(([, composer]) => composer),
  ["Beethoven", "Edvard Grieg", "Robert Schumann"]
);
