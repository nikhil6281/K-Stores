# Catalog

## Product pictures (`product-art/`)

Original drawings made for Sri Sai Stores on 11 Dec 2026. They replaced pictures that had been copied
from BigBasket, Zepto and Flipkart, which we may not use. They show the kind of item, not a brand's
pack, so the same picture can serve any brand.

| Picture | Products |
|---|---|
| `sunflower.webp`, `sunflower2.webp` | Freedom and Fortune sunflower oil |
| `groundnut.webp` | Pure groundnut oil |
| `ghee.webp` | Amul pure ghee |
| `milk.webp` | Amul Taaza toned milk |
| `curd.webp` | Fresh curd |
| `atta5.webp`, `atta1.webp` | Aashirvaad atta 5 kg and 1 kg |
| `maida.webp` | Maida |
| `rice1.webp`, `rice25.webp` | Sona masoori rice 1 kg and the big bag |
| `tea.webp` | Tea powder |

They are stored in the database under `productImages/<productId>` (`hasImage: true`), the same way
the admin panel stores an uploaded photo. To change one, upload a new photo in Admin → Products → Edit.

To redraw: `node art.mjs` writes `gallery.html`; `node export.cjs` (needs Playwright) saves one PNG per
picture into `out/`, which is then saved as WebP.

The soap pictures are the shop's own photos and were kept.

## New products (`new-products-template.csv`)

114 common items in 20 categories, with Telugu names, sizes, category IDs and fixed product IDs
(`new_...`). The **price** column holds approximate online prices from December 2026 (spot-checked
against online listings and news reports; vegetables change daily). They are a starting point only:
check every price against your own cost and the pack's MRP before importing. **mrp** is left blank,
so no discount is shown until you fill it.

1. Open the file in Google Sheets (File → Import), so the Telugu text stays correct.
2. Delete the rows for items the shop does not sell. Change names or sizes to match what you stock
   (you can add the brand, for example "Toor Dal (Tata Sampann)").
3. Correct **price** (selling price) and, if it is higher, fill **mrp**.
4. File → Download → Comma-separated values (.csv).
5. Admin → Products → **Import CSV**, check the summary, then **Apply**.

Rows without a price are skipped and listed as warnings, so nothing goes on sale by mistake.
