from pathlib import Path
import pymupdf as pdf
folder=Path(__file__).resolve().parents[1]/'样例'
folder.mkdir(exist_ok=True)
sheets=[
 [('Urban shade','城市树荫'),('The team measured surface temperature at noon.','研究小组在正午测量了路表温度。'),('A shaded path was paired with a sunny path.','每条林荫路都匹配一条向阳路。'),('The first observation began at the east gate.','首次观测从东门开始。'),('The same team recorded data on three days.','同一小组连续三天记录数据。'),('The results are shown on the next page.','下一页列出观测结果。')],
 [('Surface temperature','路表温度'),('The mean was 34 degrees in the shade.','阴凉处平均为 34 度。'),('The mean was 42 degrees in the sun.','阳光直射处平均为 42 度。'),('Shade','树荫下'),('Sun','阳光下'),('The difference was 8 degrees.','两处相差 8 度。')],
 [('Interpreting the results','结果解读'),('Surface temperature differs from air temperature.','路表温度有别于气温。'),('A cooler path does not imply cooler air.','路面较凉并不表示空气温度较低。'),('This comparison used only three days of data.','本次比较仅采用三天的数据。'),('Further observations are needed in winter.','冬季还需进一步观测。'),('All values in this example are fictional.','示例中的数据均为虚构。')]]
def create():
    d=pdf.open()
    for i,rows in enumerate(sheets):
        w,h=(680,456) if i==1 else (456,628)
        p=d.new_page(width=w,height=h)
        p.draw_rect((40,32,84,37),fill=(.08,.43,.35),color=None)
        p.draw_line((40,102),(w-40,102),width=.6,color=(.65,.78,.75))
        for j,(en,zh) in enumerate(rows):
            y=[80,151,194,237,280,323][j] if i!=1 else [80,139,177,239,298,377][j]
            p.insert_text((40,y),en,fontsize=24 if not j else 14,fontname='hebo' if not j else 'helv',color=(.06,.32,.27) if not j else (.13,.22,.24))
            if i==1 and j in (3,4):
                p.draw_rect((156,y-17,156+(340 if j==3 else 420),y+3),fill=(.08,.44,.38) if j==3 else (.91,.47,.22),color=None)
        p.draw_line((40,h-42),(w-40,h-42),width=.6,color=(.65,.78,.75))
        for j in range(3):p.draw_circle((40+10*j,h-26),2.7,color=None,fill=(.06,.40,.34) if j==i else (.79,.84,.82))
        if i==1:
            pix=p.get_pixmap(matrix=pdf.Matrix(2,2))
            new=d.new_page(width=w,height=h);new.insert_image(new.rect,stream=pix.tobytes())
            d.delete_page(i)
    source=folder/'sample.pdf'
    out=d.tobytes(deflate=True,garbage=4,no_new_id=True)
    if not source.exists() or source.read_bytes()!=out:source.write_bytes(out)
if __name__=='__main__':create()
