from sample import sheets,folder
from PIL import Image
import re,pymupdf as pdf
d=pdf.open(folder/'04 全文.pdf')
assert len(d)==3
with pdf.open(folder/'sample.pdf') as original:
    assert not original[1].get_text().strip() and original[0].get_text().strip()
out=Image.new('RGB',(1420,545),'#cddedb')
x=5
for i,g in enumerate(d):
    text=g.get_text()
    expected=[zh.replace('结果解读','怎样解读结果') for en,zh in sheets[i]]
    assert (g.rect.width>g.rect.height)==(i==1)
    assert all(re.sub(r'\s','',v) in re.sub(r'\s','',text) for v in expected),(text,expected)
    k=min(530/g.rect.height,(534 if i==1 else 425)/g.rect.width)
    pix=g.get_pixmap(matrix=pdf.Matrix(k,k))
    out.paste(Image.frombytes('RGB',(pix.width,pix.height),pix.samples),(x,5))
    x+=pix.width+5
out.crop((0,0,x,545)).save(folder/'打印预览.png')
print('PASS: 3 pages, portrait/landscape/portrait. All 18 Chinese texts and revised title verified.')
