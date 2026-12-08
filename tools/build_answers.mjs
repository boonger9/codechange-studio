// 정답 폴더 만들기: node tools/build_answers.mjs tests/answers/D_book  (src/*.mjs → *.musicxml)
import fs from 'fs';
import path from 'path';
import { buildSong } from './build_fixtures.mjs';
const dir = process.argv[2];
for (const f of fs.readdirSync(path.join(dir, 'src')).filter((x) => x.endsWith('.mjs'))) {
  const song = (await import(path.resolve(dir, 'src', f))).default;
  const xml = buildSong(song);
  fs.writeFileSync(path.join(dir, song.id + '.musicxml'), xml);
  console.log('만듦', song.id, song.title, song.measures.length + '마디');
}
