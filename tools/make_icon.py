# Bogey: a golf ball with a cheeky grin, drawn from scratch
from PIL import Image, ImageDraw, ImageFilter
import math
S=2048; im=Image.new('RGB',(S,S),'#2f9e5b'); d=ImageDraw.Draw(im)
for i in range(S): d.line((0,i,S,i),fill=(int(92-50*i/S),int(196-52*i/S),int(128-50*i/S)))
d.ellipse((-700,1500,S+700,3400),fill='#17603a')
# flag behind the ball
d.rounded_rectangle((1500,190,1552,1640),26,fill='#ffffff'); d.polygon([(1552,200),(1960,370),(1552,540)],fill='#e5391f')
cx,cy,r=930,1050,700
sh=Image.new('L',(S,S),0); ImageDraw.Draw(sh).ellipse((cx-620,1610,cx+660,1830),fill=130); im.paste('#0b3420',(0,0),sh.filter(ImageFilter.GaussianBlur(40)))
ball=Image.new('RGB',(S,S),'#ffffff'); b=ImageDraw.Draw(ball)
for k in range(90):                                  # soft round shading, lit from the upper left
    t=k/89; c=int(214+41*t); q=r*(1-t)+60*t; ox=-230*t; oy=-260*t
    b.ellipse((cx+ox-q,cy+oy-q,cx+ox+q,cy+oy+q),fill=(c,c,min(255,c+4)))
n=0
for i in range(190):                                 # dimples spread over the ball, flattened toward the rim
    z=1-(i+.5)/190; a=i*2.39996; rr=math.sqrt(1-z*z)
    x,y=cx+rr*r*math.cos(a),cy+rr*r*math.sin(a); e=max(.18,z); s=37
    if (abs(x-cx+10)<440 and -290<y-cy<400): continue     # keep the face clean
    dm=Image.new('L',(120,120),0); ImageDraw.Draw(dm).ellipse((60-s*e,60-s,60+s*e,60+s),fill=95)
    dm=dm.rotate(-math.degrees(a),resample=Image.BICUBIC); ball.paste('#9fb0ad',(int(x)-60,int(y)-60),dm)
m=Image.new('L',(S,S),0); ImageDraw.Draw(m).ellipse((cx-r,cy-r,cx+r,cy+r),fill=255); im.paste(ball,(0,0),m)
d=ImageDraw.Draw(im); K='#1b2a26'
for ex in (-215,195):
    d.ellipse((cx+ex-92,cy-235,cx+ex+92,cy+35),fill=K); d.ellipse((cx+ex-58,cy-195,cx+ex+6,cy-115),fill='#ffffff')
d.line((cx-330,cy-335,cx-130,cy-365),fill=K,width=46); d.line((cx+100,cy-420,cx+310,cy-350),fill=K,width=46)   # one raised eyebrow
for p in ((cx-330,cy-335),(cx-130,cy-365),(cx+100,cy-420),(cx+310,cy-350)): d.ellipse((p[0]-23,p[1]-23,p[0]+23,p[1]+23),fill=K)
for ex in (-400,380): 
    c=Image.new('L',(S,S),0); ImageDraw.Draw(c).ellipse((cx+ex-95,cy+45,cx+ex+95,cy+165),fill=150); im.paste('#ff9d8c',(0,0),c.filter(ImageFilter.GaussianBlur(14)))
d=ImageDraw.Draw(im)
d.chord((cx-265,cy-85,cx+265,cy+425),12,168,fill=K)
mt=Image.new('L',(S,S),0); ImageDraw.Draw(mt).chord((cx-265,cy-85,cx+265,cy+425),12,168,fill=255)
tg=Image.new('L',(S,S),0); ImageDraw.Draw(tg).ellipse((cx-130,cy+310,cx+170,cy+560),fill=255)
from PIL import ImageChops
im.paste('#f0604d',(0,0),ImageChops.multiply(mt,tg))
for n in (180,512): im.resize((n,n),Image.LANCZOS).save(rf'C:\Golf App\app\icon-{n}.png')
im.resize((1024,1024),Image.LANCZOS).save(r'C:\Golf App\iphone\BogeyGolf\Assets.xcassets\AppIcon.appiconset\icon.png')
