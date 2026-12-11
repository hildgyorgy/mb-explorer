import assert from "node:assert/strict";
import { renderTracksView } from "../assets/js/ui/render.js";

const tracks = [
  ["Concerto: I. Allegro", "first-movement"],
  ["Concerto: II. Adagio", "second-movement"],
  ["Papillons, op. 2", "standalone"],
  ["Sonata: Andante", "first-sonata-movement"],
  ["Sonata: Finale", "second-sonata-movement"],
].map(([title, id], i) => ({ title, rec: { id }, _i: i, pos: i + 1 }));

const html = renderTracksView([{ tracks }]);
const workRecordings = [...html.matchAll(/class="work-row" data-rec="([^"]*)"/g)]
  .map(([, recId]) => recId);

assert.deepEqual(workRecordings, ["first-movement", "first-sonata-movement"]);
console.log("Classical work headings carry the first movement's recording ID.");
