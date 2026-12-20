# Keyingi yurish

Shaxmat pozitsiyasini qo'ying yoki yurishlarni o'ynang: Stockfish 19 eng yaxshi yurishni strelka bilan, uchta eng yaxshi variantni va bahoni ko'rsatadi.

**Sayt:** https://qobulov.github.io/chess-next-move/

- Dvigatel brauzerning o'zida (WebAssembly, Web Worker) ishlaydi: server yo'q, hech narsa yuborilmaydi, bepul.
- Pozitsiyani taxtada qo'yish, FEN bilan yuklash, havola orqali ulashish (pozitsiya manzilning `#` qismida turadi).
- Tahlil vaqti: 0,5 dan 10 soniyagacha.

Faqat tahlil va mashq uchun: jonli o'yin paytida foydalanish chess.com va Lichess qoidalariga zid.

## Ishga tushirish

Har qanday statik server yetadi:

```bash
python3 -m http.server 8000
```

## Tarkibi

| Fayl | Nima |
| --- | --- |
| `index.html`, `style.css`, `app.js` | Sahifa, taxta va dvigatel bilan UCI orqali gaplashish |
| `engine/stockfish-19-lite-single.*` | [stockfish.js](https://github.com/nmrugg/stockfish.js) v19.0.2, bir oqimli lite build (GPL-3.0) |
| `vendor/chess.js` | [chess.js](https://github.com/jhlywa/chess.js) 1.4.0, qoidalar va FEN (BSD-2, `vendor/chess.js.LICENSE`) |

## Litsenziya

GPL-3.0 (`LICENSE`), Stockfish kabi.
