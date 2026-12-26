"""글자 위치 재기 (RapidOCR, 한국어 모델). 악보 그림 → 글자·글자별 위치 JSON
사용: python tools/ocr_page.py <출력폴더> <그림1> [<그림2> ...]
homr 설치 환경(venv)에 rapidocr가 이미 들어 있다.
"""
import json
import os
import sys

from ink import ink_boxes
from rapidocr import LangRec, ModelType, OCRVersion, RapidOCR


def make_engine():
    for ver in (OCRVersion.PPOCRV5, OCRVersion.PPOCRV4):
        try:
            # 글자 찾기(Det) 모델도 고정: 2026-12-08 RapidOCR가 기본 찾기 모델을 v6로 바꾸자 손글씨 악보 가사 94→43글자로 떨어짐
            eng = RapidOCR(params={"Rec.lang_type": LangRec.KOREAN, "Rec.ocr_version": ver, "Rec.model_type": ModelType.MOBILE,
                                   "Det.ocr_version": OCRVersion.PPOCRV5, "Det.model_type": ModelType.MOBILE})
            return eng, ver.value
        except Exception as e:  # 모델이 없으면 다음 버전
            print(f"한국어 모델 {ver.value} 준비 실패: {e}", file=sys.stderr)
    raise SystemExit("한국어 글자 인식 모델을 준비하지 못했습니다.")


def to_list(v):
    try:
        return v.tolist()
    except AttributeError:
        return v


def main():
    out_dir = sys.argv[1]
    os.makedirs(out_dir, exist_ok=True)
    eng, ver = make_engine()
    for path in sys.argv[2:]:
        r = eng(path, return_word_box=True, return_single_char_box=True)
        lines = []
        if r.txts:
            boxes = to_list(r.boxes)
            words_all = r.word_results if r.word_results else ()
            for i, (box, txt, score) in enumerate(zip(boxes, r.txts, r.scores)):
                words = words_all[i] if i < len(words_all) else ()
                chars = []
                for w in words or ():
                    if not w or len(w) < 3 or w[2] is None:
                        continue
                    chars.append({"t": w[0], "s": float(w[1]), "box": to_list(w[2])})
                lines.append({"text": txt, "score": float(score), "box": box, "chars": chars})
        stem = os.path.splitext(os.path.basename(path))[0]
        with open(os.path.join(out_dir, stem + ".ocr.json"), "w", encoding="utf-8") as f:
            json.dump({"image": path, "model": ver, "lines": lines, "ink": ink_boxes(path)}, f, ensure_ascii=False)
        print(f"{stem}: 글자 줄 {len(lines)}개, 글자 {sum(len(l['chars']) for l in lines)}개 ({ver})")


if __name__ == "__main__":
    main()
