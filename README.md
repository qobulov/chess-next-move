# Keyingi yurish

Donalarni taxtaga sudrab qo'ying va **Keyingi yurishni hisoblash** tugmasini bosing: Stockfish 19 navbatdagi tomon uchun eng yaxshi yurishni bahosi va davomi bilan ko'rsatadi, taxtada strelka chizadi.

**Sayt:** https://qobulov.github.io/chess-next-move/

- Taxta tahrirlanadi: dona sudraladi yoki bosib tanlanib boshqa katakka bosiladi, yangi dona tepadagi va pastdagi qatordan olinadi, keraksizi taxtadan tashqariga tashlanadi yoki ✕ bilan o'chiriladi. Qonuniy yurish yurish sifatida qilinadi va navbat o'tadi.
- Navbat va rokirovka huquqlari, ← → bilan pozitsiyalar tarixi, PGN yuklash, FEN kiritish va nusxalash; pozitsiya manzilning `#` qismida turadi, havola bilan ulashiladi.
- ⚙ Sozlamalar: fikrlash vaqti (1–60 soniya), 1–4 ta variant (Multi-PV), SAN yoki g1f3 yozuvi, avtomatik yurish, faqat qonuniy yurishlar rejimi va 7 donagacha bo'lgan endshpillar uchun Lichess endshpil bazasi (aniq natija). Sozlamalar va yorug'/qorong'i mavzu brauzerda saqlanadi.
- Dvigatel brauzerning o'zida (WebAssembly, Web Worker) ishlaydi: server yo'q, bepul. Faqat endshpil bazasi yoqilganda pozitsiya (FEN) tablebase.lichess.ovh ga yuboriladi.

Faqat tahlil va mashq uchun: jonli o'yin paytida foydalanish chess.com va Lichess qoidalariga zid.

## Ishga tushirish

Har qanday statik server yetadi:

```bash
python3 -m http.server 8000
```

## Tarkibi

| Fayl | Nima |
| --- | --- |
| `index.html`, `style.css`, `app.js` | Sahifa, tahrirlanadigan taxta va dvigatel bilan UCI orqali gaplashish |
| `engine/stockfish-19-lite-single.*` | [stockfish.js](https://github.com/nmrugg/stockfish.js) v19.0.2, bir oqimli lite build (GPL-3.0) |
| `vendor/chess.js` | [chess.js](https://github.com/jhlywa/chess.js) 1.4.0, qoidalar va FEN (BSD-2, `vendor/chess.js.LICENSE`) |

## Litsenziya

GPL-3.0 (`LICENSE`), Stockfish kabi.
