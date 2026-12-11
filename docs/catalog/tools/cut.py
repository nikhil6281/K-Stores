# usage: cut.py <model> <in.jpg> <out.webp> [--keep]  -> product cut out, centred on a 600x600 white square
import sys, io
from PIL import Image, ImageOps
from rembg import remove, new_session
model, src, dst = sys.argv[1:4]
keep = '--keep' in sys.argv          # photo already on white: no cut, just trim and pad
im = ImageOps.exif_transpose(Image.open(src)).convert('RGB')
im.thumbnail((1400, 1400))
if keep:
    rgba = im.convert('RGBA')
else:
    # pad with white so a tightly cropped pack is seen as a whole object on a plain background
    m = int(max(im.size) * 0.18)
    padded = ImageOps.expand(im, border=m, fill='white')
    rgba = remove(padded, session=new_session(model), post_process_mask=True)
bbox = rgba.getchannel('A').point(lambda a: 255 if a > 40 else 0).getbbox() or (0, 0, *rgba.size)
obj = rgba.crop(bbox)
S, pad = 600, 0.08
scale = min(S * (1 - 2 * pad) / obj.width, S * (1 - 2 * pad) / obj.height)
obj = obj.resize((max(1, round(obj.width * scale)), max(1, round(obj.height * scale))), Image.LANCZOS)
canvas = Image.new('RGB', (S, S), 'white')
canvas.paste(obj, ((S - obj.width) // 2, (S - obj.height) // 2), obj)
canvas.save(dst, 'WEBP', quality=84, method=6)
print(dst, obj.size)
