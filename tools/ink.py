"""그림에서 잉크 덩어리(연결 성분) 위치 뽑기 — 가사 글자의 정확한 자리를 재는 데 쓴다. (글자 인식 모델 불필요)
따로 쓰기: python tools/ink.py <그림> <ocr.json>  → ocr.json에 ink를 넣음"""
import json
import sys

import cv2


def ink_boxes(path):
    img = cv2.imread(path, cv2.IMREAD_GRAYSCALE)
    if img is None:
        return None
    h, w = img.shape
    _, bw = cv2.threshold(img, 0, 255, cv2.THRESH_BINARY_INV + cv2.THRESH_OTSU)
    n, _, st, _ = cv2.connectedComponentsWithStats(bw, connectivity=8)
    out = [[int(x), int(y), int(x + cw), int(y + ch)] for x, y, cw, ch, a in st[1:n] if a >= 6 and cw < w * 0.12 and ch < h * 0.05]
    return out if len(out) <= 12000 else None  # 잡티가 많은 사진은 쓰지 않음


if __name__ == "__main__":
    with open(sys.argv[2], encoding="utf-8") as f:
        d = json.load(f)
    d["ink"] = ink_boxes(sys.argv[1])
    with open(sys.argv[2], "w", encoding="utf-8") as f:
        json.dump(d, f, ensure_ascii=False)
    print(sys.argv[2], len(d["ink"] or []))
