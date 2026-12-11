#!/bin/bash
# usage: off.sh <barcode>... -> code | brand | name | quantity | front image url (full size)
for c in "$@"; do
  curl -s --max-time 30 -A "catalog-image-fetcher/1.0" "https://world.openfoodfacts.org/api/v2/product/$c?fields=code,product_name,brands,quantity,image_front_url" | python3 -I -c "
import json,sys
d=json.load(sys.stdin)
if d.get('status')!=1: print(sys.argv[1],'NOT FOUND'); sys.exit()
p=d['product']
print(p['code'],'|',p.get('brands'),'|',p.get('product_name'),'|',p.get('quantity'),'|',(p.get('image_front_url') or 'NO IMAGE').replace('.400.','.full.'))
" "$c"
done
