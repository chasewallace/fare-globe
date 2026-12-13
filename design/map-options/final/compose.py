
import numpy as np, math, sys, os
from PIL import Image, ImageFilter
Image.MAX_IMAGE_PIXELS=None
W,H=8192,4096
D='data/'
def ld(n,mode='L'):
    return np.asarray(Image.open(D+n).convert(mode),dtype=np.float32)/255.0
# ---------- elevation (terrarium z5 mercator -> equirect)
if not os.path.exists(D+'elev.npy'):
    mos=np.zeros((8192,8192),dtype=np.float32)
    for x in range(32):
        for y in range(32):
            a=np.asarray(Image.open(D+'tiles/t_%d_%d.png'%(x,y)).convert('RGB'),dtype=np.float32)
            mos[y*256:(y+1)*256,x*256:(x+1)*256]=a[...,0]*256+a[...,1]+a[...,2]/256-32768
    lat=90-(np.arange(H)+.5)/H*180
    lat=np.clip(lat,-85.05,85.05)
    my=(1-np.log(np.tan(np.radians(lat))+1/np.cos(np.radians(lat)))/math.pi)/2*8192-.5
    y0=np.clip(np.floor(my).astype(int),0,8190); f=(my-y0)[:,None]
    elev=mos[y0]*(1-f)+mos[y0+1]*f
    np.save(D+'elev.npy',elev.astype(np.float32))
elev=np.load(D+'elev.npy')
land=ld('land-8192.png'); lakes=ld('lakes-8192.png'); glac=ld('glacier-8192.png'); bathy=ld('bathy-8192.png')
def up(path,w=W,h=H,mode='RGB'):
    return np.asarray(Image.open(path).convert(mode).resize((w,h),Image.BICUBIC),dtype=np.float32)/255.0
bm=up('../bluemarble-4096.jpg'); rel=up('../relief-4096.jpg',mode='L')
hexc=lambda s:np.array([int(s[i:i+2],16) for i in (1,3,5)],dtype=np.float32)/255.0
def mix(a,b,t): return a+(b-a)*t[...,None]
veg=np.clip((bm[...,1]-bm[...,0]-0.01)/0.12,0,1)
veg=np.asarray(Image.fromarray((veg*255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(3)),dtype=np.float32)/255.0
# ---------- ocean bands from NE bathymetry (index 0 = shelf/all ocean, 11 = >10000m)
idx=np.rint((bathy*255-20)/18).astype(np.int32)  # -1 for black(land/unfilled)
BANDS=['#233950','#213650','#20334B','#1D3047','#1B2C42','#19283D','#172539','#152235','#131F31','#121C2D','#101A2A','#0E1726']
lut=np.stack([hexc(c) for c in BANDS])
def ocean_bands():
    return lut[np.clip(idx,0,11)]
# ---------- hillshade
def hillshade(e, z, az_list, alt, wts):
    from numpy import gradient
    lat=90-(np.arange(H)+.5)/H*180
    cell=40075016.0/W
    dx=(cell*np.cos(np.radians(lat))).clip(cell*0.02)[:,None]
    dy=cell
    ee=np.asarray(Image.fromarray(e).filter(ImageFilter.GaussianBlur(0.8)),dtype=np.float32) if False else e
    gy,gx=np.gradient(ee,dy,axis=(0,1)) if False else (None,None)
    gy=np.gradient(ee,axis=0)/dy*-1  # north positive
    gx=np.gradient(ee,axis=1)/dx
    gx=np.clip(gx,-1,1)  # polar cells
    slope=np.arctan(z*np.hypot(gx,gy)); aspect=np.arctan2(gy,-gx)  # aspect measured as downslope? use standard
    s=0
    for az,w in zip(az_list,wts):
        a=math.radians(360-az+90)
        s=s+w*(np.sin(math.radians(alt))*np.cos(slope)+np.cos(math.radians(alt))*np.sin(slope)*np.cos(a-aspect))
    return s, np.sin(math.radians(alt))
def save_jpg(arr,name,q=88,sizes=(8192,4096,2048)):
    im=Image.fromarray((np.clip(arr,0,1)*255+.5).astype(np.uint8))
    for s in sizes:
        t=im if s==W else im.resize((s,s//2),Image.LANCZOS)
        t.save(name%s,quality=q,optimize=True)
def save_png(arr,name,sizes=(8192,4096,2048)):
    im=Image.fromarray((np.clip(arr,0,1)*255+.5).astype(np.uint8))
    for s in sizes:
        t=im if s==W else im.resize((s,s//2),Image.LANCZOS)
        t.save(name%s,optimize=True)

OCEAN_A=hexc('#182434'); NEUT=hexc('#5C605E'); GREEN=hexc('#4E6854'); ICE=hexc('#969CA0')
lk=np.asarray(Image.fromarray((lakes*255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(.4)),dtype=np.float32)/255.0
def land_color(highland=True, ice_c=ICE):
    c=mix(np.broadcast_to(NEUT,(H,W,3)),np.broadcast_to(GREEN,(H,W,3)),veg)
    if highland:
        e=np.clip((elev-1200)/3300,0,1)
        c=mix(c,np.broadcast_to(hexc('#7C7A74'),(H,W,3)),e*0.8)
    g=np.clip(glac,0,1)
    c=mix(c,np.broadcast_to(ice_c,(H,W,3)),g)
    return c

which=sys.argv[1]
if which=='A':
    oc=np.broadcast_to(OCEAN_A,(H,W,3))*(1+0.16*(rel-0.5))[...,None]
    lc=land_color(highland=False)
    lc=lc*(1+0.44*(rel-0.5))[...,None]
    img=mix(oc,lc,land)
    img=mix(img,np.broadcast_to(OCEAN_A*1.12,(H,W,3)),lk*land)
    save_jpg(img,'A-base-%d.jpg')
else:
    ob=ocean_bands()
    ice_c=hexc('#B4BDC4') if which=='C' else ICE
    lc=land_color(True,ice_c)
    img=mix(ob,lc,land)
    wl=np.broadcast_to(hexc('#243A52'),(H,W,3))
    img=mix(img,wl,lk*land)
    save_jpg(img,which+'-base-%d.jpg')
    # shade: land-only relief shade
    s,s0=hillshade(elev,3.2 if which=='B' else 2.4,[315,35],42,[0.7,0.3])
    k=(s-s0)
    # flat areas -> 0 ; add NE gray relief fine detail
    fine=(rel-0.5)*0.9
    k=k*1.7+fine*0.5
    k=np.where(land>0.5,k,k*0.0)*np.clip(land*1.0,0,1)
    k=k*(1-lk)*(1-glac*0.6)
    np.save(D+which+'-shade.npy',k.astype(np.float32))
    # encode: 128 neutral, +-127 => k +-0.6
    enc=np.clip(0.5+k/1.2,0,1)
    save_png(enc,which+'-shade-%d.png')
print('done',which)
