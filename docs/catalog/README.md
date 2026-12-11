# Catalog

## Your own photos: Admin → Products → Edit → Add photo

The **Add photo** button turns a shop photo into a square catalogue photo on a white background, in the
browser (no upload to any other service). Code: `app/admin/photo-clean.js`.

- **Best results:** put the pack on plain white paper in daylight, with some space around it.
- **White background** (on by default) finds the paper colour at the photo's edges and turns it white,
  then crops and centres the pack. **Clean-up strength** starts on Auto: lower it if part of the pack
  goes missing, raise it if shadows are left.
- If the background cannot be separated safely (cloth, a mat, or the pack filling the whole photo),
  the photo is **kept as it is** on a white square, so nothing on the pack is erased.
- **Clean up current photo** re-does a photo that is already saved; **Undo** keeps the saved one.
- Nothing changes in the store until **Save**. A new photo also replaces an old photo link.

## Real product photos (`real-photos/`), 11 Dec 2026

Ten products now show real photos on a white background, stored in `productImages/<productId>`:

| Photo | Product | Source and licence |
|---|---|---|
| `freedom-sunflower-oil-1l.webp` | Freedom sunflower oil | Open Food Facts 8906035030055, CC BY-SA 3.0 |
| `fortune-sunlite-1l.webp` | Fortune Sunlite sunflower oil | Open Food Facts 8906007280242, CC BY-SA 3.0 |
| `amul-pure-ghee.webp` | Amul pure ghee | Open Food Facts 8901262030151, CC BY-SA 3.0 |
| `amul-taaza-500ml.webp` | Amul Taaza toned milk | Open Food Facts 8901262260121, CC BY-SA 3.0 |
| `aashirvaad-atta-5kg.webp` | Aashirvaad atta 5 kg | Open Food Facts 8901725121129, CC BY-SA 3.0 |
| `aashirvaad-atta-1kg.webp` | Aashirvaad atta 1 kg | Open Food Facts 8901725121143, CC BY-SA 3.0 |
| `maida.webp` | Maida | Commons "All-Purpose Flour (4107895947).jpg", Veganbaking.net, CC BY-SA 2.0 |
| `sona-masoori-rice.webp` | Sona masoori raw rice 1 kg | Commons "Uncooked ST25 rice on bamboo surface.jpg", VinhNguyen.1257, CC BY-SA 4.0 |
| `rice-bag.webp` | Sona masoori rice bag | Commons "Thai jasmine rice uncooked.jpg", Takeaway, CC BY-SA 3.0 |
| `tea-powder.webp` | Tea powder | Commons "Black Tea sold in JianYang.JPG", PanShiBo, CC BY-SA 3.0 |

These licences require credit, so the site has a **Photo credits** page (`photo-credits.html`, linked
from Account). Add a line there whenever a free-licence photo is added. Our edited versions (cropped,
white background) are shared under the same licence.

Groundnut oil and curd keep the drawings: no good free photo was found. The soaps keep the shop's own
photos. The best photo for any product is one taken in the shop: put the pack on white paper in
daylight, fill the frame, and upload it in Admin → Products → Edit.

Never use photos from BigBasket, Zepto, Flipkart, Amazon, Blinkit or other shops: they own them.

`tools/` holds the scripts used: `off.sh` (Open Food Facts lookup by barcode), `commons.py` (Commons
search with a contact sheet), `lic.py` (licence and author of a Commons file) and `cut.py` (cut-out onto
a 600×600 white square with rembg).

## Drawings (`product-art/`)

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
