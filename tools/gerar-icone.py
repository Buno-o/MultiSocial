import os, sys
OUT = sys.argv[1] if len(sys.argv) > 1 else '.'
os.makedirs(OUT, exist_ok=True)
# Gera o ícone do MultiSocial (escudo neon com balão): PNGs e .ico. Uso: python3 tools/gerar-icone.py pasta_de_saida
import cairo, math
from PIL import Image
def render(S):
    s=cairo.ImageSurface(cairo.FORMAT_ARGB32,S,S); c=cairo.Context(s)
    k=S/240; c.scale(k,k)
    def rrect(x,y,w,h,r):
        c.new_sub_path(); c.arc(x+w-r,y+r,r,-math.pi/2,0); c.arc(x+w-r,y+h-r,r,0,math.pi/2); c.arc(x+r,y+h-r,r,math.pi/2,math.pi); c.arc(x+r,y+r,r,math.pi,1.5*math.pi); c.close_path()
    def shield():
        c.move_to(120,40); c.curve_to(150,58,180,60,196,60); c.curve_to(196,140,170,185,120,206)
        c.curve_to(70,185,44,140,44,60); c.curve_to(60,60,90,58,120,40); c.close_path()
    m=8  # margem para o ícone não encostar na borda
    c.save(); c.translate(m,m); c.scale((240-2*m)/240,(240-2*m)/240)
    rrect(0,0,240,240,54); c.set_source_rgb(0x05/255,0x07/255,0x0F/255); c.fill()
    c.set_line_join(cairo.LINE_JOIN_ROUND)
    small = S < 48
    layers = ((14,1),) if small else ((22,0.12),(14,0.25),(7,1))
    for w,a in layers:
        shield(); c.set_line_width(w if not small else 16); c.set_source_rgba(0.2,1,0.85,a); c.stroke()
    bw,bh=(80,58) if small else (68,50)
    x,y=120-bw/2,118-bh/2
    rrect(x,y,bw,bh,16); c.set_source_rgba(0.2,1,0.85,1); c.fill()
    tx=x+bw*0.24; c.move_to(tx-8,y+bh-1); c.line_to(tx-14,y+bh+bh*0.3); c.line_to(tx+10,y+bh-1); c.close_path(); c.fill()
    r = 6 if small else 4.6; gap = 19 if small else 16
    for i in range(3): c.arc(120-gap+i*gap,118,r,0,2*math.pi); c.set_source_rgb(0x05/255,0x07/255,0x0F/255); c.fill()
    c.restore()
    return s
render(1024).write_to_png(OUT + '/neon-1024.png')
render(512).write_to_png(OUT + '/neon-512.png')
imgs=[]
for S in (16,24,32,48,64,128,256):
    render(S).write_to_png(f'{OUT}/neon-{S}.png'); imgs.append(Image.open(f'{OUT}/neon-{S}.png').convert('RGBA'))
imgs[-1].save(f'{OUT}/neon.ico', sizes=[(i.width,i.height) for i in imgs], append_images=imgs[:-1])
