// 1073 왕의 명령 전달할 사자여 (National Hymn, G. W. Warren) — Public Domain. 책 사진 정답(사람이 받아 적음, 2026-12-08 사진과 대조).
// '아멘'(17마디)은 그림에서 2절 줄에 한 번 적혀 있음 → 2절에만.
const M = (notes, opt) => ({ notes, opt });
export default {
  id: 'book_1073', title: '왕의 명령 전달할 사자여', fifths: 4, beats: 4, beatType: 4,
  measures: [
    M('[E] E4/h [E/B] E4/q. [B7] F#4/8'),
    M('[E] G#4/h. [A] A4/q'),
    M('[E/B] G#4/q E4/q [B7] E4/q D#4/q'),
    M('[E] E4/h. r/q'),
    M('[C#m] E4/h G#4/q. G#4/8'),
    M('[G#m] B4/h. [F#/A#] C#5/q'),
    M('[B] D#5/q B4/q [F#] B4/q A#4/q'),
    M('[B] B4/w'),
    M('B4/h B4/q B4/q'),
    M('[G] B4/h. B4/q'),
    M('[Bm/F#] D5/q B4/q [F#] B4/q A#4/q'),
    M('[B] B4/h. r/q'),
    M('[E/G#] E5/h [A] D#5/q. C#5/8'),
    M('[E] B4/h. B4/q'),
    M('[F#m] A4/q G#4/q [B7] F#4/q F#4/q'),
    M('[E] E4/w', { double: true }),
    M('[A] E4/h [E] E4/h'),
  ],
  verses: [
    '왕의명령전달할사자여불멸의소식손에들고서그소식널리전파하여서대왕의길을곧게닦아라' + '__',
    '마른사막또습한땅거쳐밀림과바다높은산지나주저치말고길을닦아서주님의길을예비하여라' + '아멘',
    '믿음주사그길을닦아서약속의성취보게하소서싸움이없고다툼그칠때평화의왕이오시리로다' + '__',
  ],
};
