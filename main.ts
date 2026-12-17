// The Perfect Alibi • a one-panel cartoon in printer's ink
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { deflateSync } from 'node:zlib'

const side = 1024, S = 4, N = side*S
type Point = [number,number]
type Paint = string | ((y:number)=>number)
const sheet = new Uint32Array(N*N)
const rgb = (hex:string)=>parseInt(hex,16)
function wash(y0:number,y1:number,a:string,b:string):Paint {
  const A=rgb(a), B=rgb(b)
  return y=>{
    const t=Math.max(0,Math.min(1,(y-y0)/(y1-y0)))
    const mix=(n:number)=>Math.round(((A>>n)&255)*(1-t)+((B>>n)&255)*t)
    return mix(16)<<16 | mix(8)<<8 | mix(0)
  }
}
const ink='302231', brown='713318', copper='B34F16', amber='E3811F',
      gold='FFB632', honey='FFD565', butter='FFE9A3', milk='FFFCED',
      chalk='FFFEF5', ice='C1DAD9', shade='769BA6', teal='102F42'
let seed=70823
function random(){
  seed=(Math.imul(seed,1664525)+1013904223)>>>0
  return seed/4294967296
}

// Paths are laid out in page units. A half-open scanline rule keeps adjacent
// spans watertight, including rows that pass exactly through a vertex.
// Keep one reusable edge table. Most brush polygons have just two crossings
// on a row, even when the centreline of the stroke has hundreds of points.
const crossings = Array.from({length:N}, (): number[] => [])
function sampleIndex(coordinate: number) {
  return Math.max(0, Math.min(N, Math.ceil(coordinate - 0.5)))
}
function span(row: number, x0: number, x1: number, color: number) {
  const start = sampleIndex(x0)
  const end = sampleIndex(x1)
  const offset = row * N
  if (start < end) sheet.fill(color, offset + start, offset + end)
}
function fill(vertices: Point[], paint: Paint | number) {
  let low = N
  let high = 0
  for (let i = 0; i < vertices.length; i++) {
    const from = vertices[i]
    const to = vertices[(i + 1) % vertices.length]
    const top = from[1] < to[1] ? from : to
    const bottom = top === from ? to : from
    const begin = sampleIndex(top[1] * S)
    const end = sampleIndex(bottom[1] * S)
    if (begin === end) continue
    low = Math.min(low, begin)
    high = Math.max(high, end)
    const slope = (bottom[0] - top[0]) / (bottom[1] - top[1])
    for (let row = begin; row < end; row++) {
      const dy = row + 0.5 - top[1] * S
      crossings[row].push(top[0] * S + dy * slope)
    }
  }
  const pigment = typeof paint === 'string' ? rgb(paint) : paint
  for (let row = low; row < high; row++) {
    const hits = crossings[row]
    if (hits.length === 0) continue
    const value = typeof pigment === 'number' ? pigment : pigment((row + 0.5) / S)
    if (hits.length === 2) {
      span(row, Math.min(...hits), Math.max(...hits), value)
    } else {
      if (hits.length % 2) throw Error('Unpaired edge at scanline ' + row)
      hits.sort((a,b) => a - b)
      for (let h = 0; h < hits.length; h += 2) {
        span(row, hits[h], hits[h + 1], value)
      }
    }
    hits.length = 0
  }
}
function disk(x: number, y: number, radius: number, color: number) {
  const cx = S * x
  const cy = S * y
  const r = S * radius
  const last = sampleIndex(cy + r)
  for (let row = sampleIndex(cy - r); row < last; row++) {
    const depth = row + 0.5 - cy
    const halfWidth = Math.sqrt(Math.max(0, r*r - depth*depth))
    span(row, cx - halfWidth, cx + halfWidth, color)
  }
}

// Pen pressure follows physical distance travelled, independent of the
// sampling density. This keeps a brow smooth across adjoining curves.
function pressureProfile(points: Point[], radius: number, taper: boolean) {
  const profile = new Float64Array(points.length)
  if (!taper) return profile.fill(radius)
  for (let i = 1; i < points.length; ++i) {
    const dx = points[i][0] - points[i-1][0]
    const dy = points[i][1] - points[i-1][1]
    profile[i] = profile[i-1] + Math.hypot(dx, dy)
  }
  const total = profile[profile.length-1]
  if (!total) return profile.fill(radius)
  for (let i = 0; i < points.length; ++i) {
    const fraction = profile[i] / total
    const pressure = Math.sin(Math.PI * fraction) ** 0.58
    profile[i] = radius * (0.13 + 0.87 * pressure)
  }
  return profile
}
function brush(points: Point[], width: number, color: string, closed=false, taper=false) {
  const paint = rgb(color)
  // Straight accent marks need internal samples too, or they stay hairlines.
  if (taper && points.length === 2) {
    const [start, finish] = points
    points = Array.from({length:9}, (_, j): Point => [
      start[0] + (finish[0] - start[0]) * j / 8,
      start[1] + (finish[1] - start[1]) * j / 8
    ])
  }
  const widths = pressureProfile(points, width / 2, taper)
  for (let i = 0; i < points.length; i++) {
    const next = (i + 1) % points.length
    const [x,y] = points[i]
    const [u,v] = points[next]
    const r0 = widths[i]
    const r1 = widths[next]
    disk(x, y, r0, paint)
    if (next === 0 && !closed) break
    const length = Math.hypot(u-x, v-y)
    if (length < 0.001) continue
    const nx = (y-v) / length
    const ny = (u-x) / length
    fill([
      [x+nx*r0, y+ny*r0], [u+nx*r1, v+ny*r1],
      [u-nx*r1, v-ny*r1], [x-nx*r0, y-ny*r0]
    ], paint)
  }
}
function path(s:string):Point[]{
  const t=s.match(/[MLQCZ]|-?\d+(?:\.\d+)?/g)!
  const p:Point[]=[]
  let i=0
  const pt=():Point=>[+t[i++],+t[i++]]
  while(i<t.length){
    const mode=t[i++]
    if(mode==='Z')break
    if(mode==='M'||mode==='L'){p.push(pt());continue}
    if(mode!=='Q'&&mode!=='C')throw Error('path '+s)
    const [x,y]=p[p.length-1], [a,b]=pt(), [c,d]=pt()
    const [e,f]=mode==='C'?pt():[c,d]
    const steps=Math.max(8,Math.ceil(Math.sqrt(Math.hypot(x-a,y-b)+Math.hypot(a-c,b-d)+Math.hypot(c-e,d-f))*1.8))
    for(let j=1;j<=steps;j++){
      const h=j/steps,k=1-h
      if(mode==='Q')p.push([k*k*x+2*k*h*a+h*h*c,k*k*y+2*k*h*b+h*h*d])
      else p.push([k**3*x+3*k*k*h*a+3*k*h*h*c+h**3*e,k**3*y+3*k*k*h*b+3*k*h*h*d+h**3*f])
    }
  }
  return p
}
function shape(p:Point[],c:Paint,w=0,k=ink){fill(p,c);if(w)brush(p,w,k,true)}
function D(c:Paint,s:string,w=0,k=ink){shape(path(s),c,w,k)}
function L(s:string,w=4,k=ink){brush(path(s),w,k)}
function pen(s:string,w=4,k=ink){brush(path(s),w,k,false,true)}
function oval(x:number,y:number,rx:number,ry:number,c:Paint,w=0,k=ink,rot=0) {
  const p:Point[]=[]
  const n=Math.max(20,Math.ceil(6*Math.sqrt(Math.max(rx,ry))))
  for(let j=0;j<n;j++){
    const a=Math.PI*2*j/n,u=rx*Math.cos(a),v=ry*Math.sin(a)
    p.push([x+u*Math.cos(rot)-v*Math.sin(rot),y+u*Math.sin(rot)+v*Math.cos(rot)])
  }
  shape(p,c,w,k)
}

// Resolve sixteen subpixels into one RGB triplet. Leave one zero pixel
// at the left of the row as padding for both horizontal predictors.
const channels = 3
const stride = side * channels
function resolveRow(y: number, dest: Buffer) {
  const samples = S*S
  for (let x = 0; x < side; x++) {
    const first = y*S*N + x*S
    let red = 0
    let green = 0
    let blue = 0
    for (let dy = 0; dy < S; dy++) {
      const base = first + dy*N
      for (let dx = 0; dx < S; dx++) {
        const packed = sheet[base+dx]
        red += packed >>> 16
        green += (packed >>> 8) & 255
        blue += packed & 255
      }
    }
    const pos = channels * (x + 1)
    dest[pos] = Math.round(red / samples)
    dest[pos+1] = Math.round(green / samples)
    dest[pos+2] = Math.round(blue / samples)
  }
}
function paeth(left: number, up: number, corner: number) {
  const target = left + up - corner
  const dl = Math.abs(target - left)
  const du = Math.abs(target - up)
  const dc = Math.abs(target - corner)
  if (dl <= du && dl <= dc) return left
  return du <= dc ? up : corner
}
// Flat colour fields favour the Sub filter. On textured rows, the sum
// of absolute residuals alone can overestimate the cost of repetition.
// Encode both predictions and keep the shorter stream, breaking ties by
// a fixed order. The two variants decode to the exact same RGB bytes.
function compressedScanlines() {
  const adaptive = Buffer.alloc(side * (stride + 1))
  const horizontal = Buffer.alloc(adaptive.length)
  const candidates = Array.from({length:5}, () => Buffer.alloc(stride))
  const costs = new Uint32Array(5)
  let current = Buffer.alloc(stride + channels)
  let previous = Buffer.alloc(current.length)
  for (let y = 0; y < side; y++) {
    resolveRow(y, current)
    costs.fill(0)
    for (let i = 0; i < stride; i++) {
      const pixel = current[i + channels]
      const left = current[i]
      const up = previous[i + channels]
      const corner = previous[i]
      candidates[0][i] = pixel
      candidates[1][i] = pixel - left
      candidates[2][i] = pixel - up
      candidates[3][i] = pixel - ((left + up) >>> 1)
      candidates[4][i] = pixel - paeth(left, up, corner)
      for (let f = 0; f < candidates.length; f++) {
        const residual = candidates[f][i]
        costs[f] += Math.min(residual, 256 - residual)
      }
    }
    const best = costs.indexOf(Math.min(...costs))
    const offset = y * (stride + 1)
    adaptive[offset] = best
    candidates[best].copy(adaptive, offset + 1)
    horizontal[offset] = 1
    candidates[1].copy(horizontal, offset + 1)
    const swap = current
    current = previous
    previous = swap
  }
  const options = {level: 9, strategy: 0, memLevel: 8, windowBits: 15}
  const mixed = deflateSync(adaptive, options)
  const sub = deflateSync(horizontal, options)
  return mixed.length <= sub.length ? mixed : sub
}

const checksumTable = Uint32Array.from({length:256}, (_, initial) => {
  let value = initial
  for (let bit = 0; bit < 8; bit++) {
    const mask = (value & 1) ? 0xedb88320 : 0
    value = (value >>> 1) ^ mask
  }
  return value >>> 0
})
function chunk(name: 'IHDR'|'IDAT'|'IEND', payload: Buffer) {
  const size = payload.length
  const record = Buffer.alloc(size + 12)
  record.writeUInt32BE(size, 0)
  record.write(name, 4, 4, 'ascii')
  payload.copy(record, 8)
  let crc = 0xffffffff
  for (let i = 4; i < size + 8; i++) {
    const index = (crc ^ record[i]) & 255
    crc = (crc >>> 8) ^ checksumTable[index]
  }
  record.writeUInt32BE((~crc) >>> 0, size + 8)
  return record
}
function png() {
  const header = Buffer.alloc(13)
  header.writeUInt32BE(side, 0)
  header.writeUInt32BE(side, 4)
  header[8] = 8 // bits per channel
  header[9] = 2 // RGB, no alpha
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk('IHDR', header),
    chunk('IDAT', compressedScanlines()),
    chunk('IEND', Buffer.alloc(0))
  ])
}

// Room and upholstered silhouette

D(wash(0,430,'FFEFCB','F2B985'),'M0 0 L1024 0 L1024 1024 L0 1024Z')
D(wash(900,1024,'D88B66','F7C694'),'M0 898 L1024 898 L1024 1024 L0 1024Z')
for(const x of [-18,211,441,735,919])pen(`M${x} 908 L${x+(x-500)*.23} 1030`,2,'BC765C')
oval(510,932,560,44,'A85A48')
oval(498,931,471,30,'633639')
for(const x of [43,874]) {
  D('613831',`M${x} 862 L${x+102} 862 L${x+83} 951 Q${x+40} 963 ${x+14} 951Z`,6)
}
D('0F4051','M-42 543 Q-83 285 20 242 Q44 223 129 218 Q497 184 892 218 Q1052 215 1068 332 L1080 849 Q1071 929 940 931 L63 931 Q-50 933 -48 857Z',9)
D(wash(206,656,'278B91','0A4255'),'M9 580 Q-21 341 42 263 C67 226 293 208 457 212 Q506 214 512 259 Q530 211 598 211 C867 213 967 231 989 279 Q1037 363 1005 611 L973 717 L50 725Z',8)
L('M29 477 Q11 294 83 263 Q182 232 411 236',4,'61B8AE')
L('M604 234 Q911 235 962 276 Q997 308 997 458',4,'61B8AE')
for(const x of [150,870]){
  const y=422
  for(const [dx,dy] of [[-110,-69],[62,-84],[91,85],[-64,97]]){
    D('13566A',`M${x-12} ${y+9} Q${x+dx*.5} ${y+dy*.35} ${x+dx} ${y+dy} Q${x+dx*.38} ${y+dy*.3} ${x+10} ${y-8}Z`)
    pen(`M${x} ${y} Q${x+dx*.43} ${y+dy*.3} ${x+dx} ${y+dy}`,3,teal)
  }
  oval(x,y+4,21,19,teal)
  oval(x,y,18,16,'207589',4,teal)
  pen(`M${x-14} ${y} Q${x-8} ${y-15} ${x+11} ${y-9}`,4,'67C3B6')
}
D('0D354B','M1 543 Q208 621 508 616 Q860 614 1026 511 L1024 906 L0 910Z')
pen('M-2 894 Q483 918 1037 891',6,'286678')
// Deep, rolled arms with a continuous piping seam.
for(const mirror of [false,true]){
  const flip=(s:string):Point[]=>path(s).map(([x,y])=>[mirror?1024-x:x,y])
  shape(flip('M-42 573 Q-29 509 40 504 Q139 483 197 561 L201 673 L145 872 Q88 911 -21 886Z'),wash(490,818,'33A59D','0B4F65'),8)
  shape(flip('M-30 630 C-31 507 136 500 148 611 Q161 753 125 878 Q66 908 -33 886Z'),wash(537,870,'27888D','125267'),7)
  brush(flip('M-19 591 C21 525 126 539 130 618 Q141 712 111 866'),4,'67C0AE')
  brush(flip('M-10 676 C28 718 98 676 76 628 C60 590 12 609 25 638'),5,teal,false,true)
  brush(flip('M-8 529 Q68 487 143 534'),7,'86D4B8',false,true)
}
// One bulging, slumped seat. The front edge will be split by the rupture.
D(wash(678,915,'318E97','0D5069'),'M117 664 Q147 595 306 597 L766 600 Q887 609 911 698 Q956 775 910 868 Q890 906 800 907 Q524 932 185 899 Q91 891 96 799 Q95 707 117 664Z',9)
D(wash(589,806,'14717C','43B3A8'),'M112 674 Q147 601 267 595 Q552 575 790 600 Q887 606 922 716 Q934 758 849 781 Q498 832 139 777 Q94 770 102 717Z',6,teal)
L('M111 775 Q145 807 440 811',4,'5DC9B1')
pen('M124 855 Q291 913 582 881',4,teal)
pen('M150 790 Q185 818 275 834',4,teal)
oval(491,716,355,63,'125468')

// A cloud of stuffing is made of irregular interlocking wisps, with a cool
// underside and a few internal curls. Each tuft has an independent contour.
function tuft(x:number,y:number,rx:number,ry:number,angle=0,w=4, lobes=8){
  const p:Point[]=[], ca=Math.cos(angle),sa=Math.sin(angle)
  const point=(u:number,v:number):Point=>[x+rx*u*ca-ry*v*sa,y+rx*u*sa+ry*v*ca]
  // Each edge is a soft cubic arch. Let the control points overshoot
  // the ends tangentially, so the cotton curls back on itself.
  const radii=Array.from({length:lobes},()=>.70+random()*.24)
  for(let j=0;j<lobes;j++){
    const h=2*Math.PI/lobes, a=h*j, k=radii[j], v=radii[(j+1)%lobes]
    const puff=(lobes<=6 ? 1.32 : 1.02)+random()*.24
    const x0=k*Math.cos(a),y0=k*Math.sin(a),x1=v*Math.cos(a+h),y1=v*Math.sin(a+h)
    const ca0=puff*Math.cos(a-h*.05), sa0=puff*Math.sin(a-h*.05)
    const ca1=puff*Math.cos(a+h*1.16),sa1=puff*Math.sin(a+h*1.16)
    for(let i=0;i<20;i++){
      const t=i/20, b=1-t
      p.push(point(x0*b**3+3*t*b*b*ca0+3*t*t*b*ca1+x1*t**3,
                   y0*b**3+3*t*b*b*sa0+3*t*t*b*sa1+y1*t**3))
    }
  }
  shape(p,ice)
  const q=p.map(([u,v]):Point=>[x+(u-x)*.94-rx*.04,y+(v-y)*.81-ry*.17])
  fill(q,chalk)
  brush(p,w,ink,true)
  if(rx>22){
    const strand=Math.floor(x+y)%4
    const hook=strand===0 ? path('M-48 11 Q-22 -25 -4 -6 C-6 -20 23 -41 38 -15') :
       strand===1 ? path('M-49 2 C-29 -15 6 -23 1 -2 C-4 14 -23 8 -16 -3') :
       strand===2 ? path('M-50 32 Q-27 40 -10 26 Q1 39 13 23') :
       path('M-24 -6 C-8 -21 15 -19 20 -1 Q46 -9 46 14')
    brush(hook.map(([u,v])=>point(u*.011,v*.011)),w*.68,shade,false,true)
    const [u,v]=point(.31,.49)
    pen(`M${u-rx*.18} ${v} Q${u} ${v+ry*.14} ${u+rx*.19} ${v-ry*.16}`,w*.65,shade)
  }
}
function fleck(x:number,y:number,r:number,turn:number){
  tuft(x,y,r,r*.72,turn,r>13?3.1:2.2,r>15?7:6)
}
for(const [x,y,a,b,r] of [
  [145,579,99,71,-.33],[218,541,98,79,.23],[277,485,79,61,.44],
  [300,601,139,88,-.2],[64,685,73,63,-.5],[178,680,142,93,0],
  [754,545,106,116,.56],[892,566,107,73,-.3],[811,633,155,88,.1],
  [961,657,84,83,.42],[926,717,80,55,-.3]
])tuft(x,y,a,b,r,5.6,Math.round(a/16)+3)
for(const f of [[29,460,18,.2],[96,489,12,-.2],[225,419,25,-.43],[790,414,16,.4],
  [950,463,26,-.4],[977,502,9,.1],[727,462,10,.5],[34,757,12,-.6],
  [181,127,25,-.41],[211,150,8,.3],[255,317,10,.2],[909,150,12,.5],[944,318,16,.3]]){
  fleck(f[0],f[1],f[2],f[3])
}

// A jagged hole with a deep interior, peeled fabric and unravelled stitches.
D('17182C','M317 816 L446 777 L451 749 L532 761 L644 710 L671 735 L766 690 L745 722 L863 690 L802 739 L921 747 L852 782 L881 804 L818 811 L816 855 L750 842 L711 889 L644 867 L566 900 L550 868 L450 882 L471 865 L355 851 L392 830Z',7)
D('542638','M378 815 Q515 749 662 770 L539 825 L503 796 L429 810 L446 818Z')
D('0F4153','M625 743 L744 683 L710 734 L876 682 L798 738 L920 746 L823 777 Q741 733 625 743Z',5)
D('60BEB1','M684 738 L811 696 L772 723 L789 723 L712 759Z',4)
D('228697','M638 835 L714 877 L745 845 L795 872 L818 827 L848 847 L821 776 L746 795Z',6)
L('M648 848 L710 891 L739 864 L789 891 L825 852',3,teal)
for(const s of ['M838 774 C887 782 867 849 895 845 Q909 841 889 833','M512 846 Q475 849 490 896 Q494 921 511 912 Q518 894 496 889',
  'M797 710 Q861 653 868 683 Q871 710 837 694','M726 852 Q721 907 693 917'])L(s,3,ink)
tuft(779,730,71,49,-.39,5)
tuft(747,781,66,55,-.36,5)
tuft(789,833,97,72,.63,5,9)
tuft(606,847,65,32,-.12,4)
tuft(534,828,53,31,-.15,4,7)
tuft(477,839,34,25,.05,3.5)
// Exposed selvedge, a strip of fabric hanging down and a pulled seam.
D('56C4B0','M315 817 L372 822 Q416 836 470 844 L434 866 L459 889 L399 873 L397 913 L372 876 L321 885 L344 857 L296 838Z',6)
D('21758A','M297 838 L361 848 L377 876 L397 913 L399 873 L459 889 L434 866 L470 844 L383 860Z',4)
D('238290','M538 848 L590 865 Q658 847 694 825 L674 856 L719 886 L668 878 L633 923 L622 899 L588 913Z',6)
D('72CDB4','M538 848 L589 865 Q648 854 694 825 L639 876 L634 916 L614 877Z',4)
pen('M547 852 Q569 880 581 913',4,teal)
for(let i=0;i<8;i++){
  const x=345+i*13,y=820+i*3
  L(`M${x} ${y} L${x-4} ${y+12}`,3.6,'FFEFC6')
}
for(let i=0;i<6;i++){
  const x=599+i*13,y=859-i*i
  L(`M${x} ${y} L${x+4} ${y+11}`,3,'FFEFC6')
}
L('M422 841 Q442 831 449 860 C451 904 402 892 422 911 Q435 922 451 914',2.7,ink)
L('M661 852 C697 845 659 792 703 811 Q721 822 708 833 Q693 838 704 819',3,ink)
D('171B29','M136 759 L239 731 L184 717 L281 728 L262 691 L349 741 L346 804 L271 791 L227 832 L224 791 L159 815 L191 778Z',6)
D('49B6A7','M167 768 Q241 780 297 749 L248 786 L248 851 L218 804 L195 814Z',5)
tuft(231,752,92,44,-.15,5)
tuft(191,792,64,51,-.5,5)

// The sitter: tail, haunches and the two legs flank the pale bib.

D(wash(403,717,'FFCC52','DA6214'),'M386 646 C189 718 157 561 209 458 Q144 482 139 536 L131 502 Q89 573 118 639 L91 615 Q115 705 196 719 L169 724 Q259 760 391 711Z',8)
D(butter,'M203 467 Q149 559 191 620 L161 603 Q168 637 197 660 Q124 621 144 542 Q152 497 203 467Z')
D('FFDB75','M119 632 Q159 698 258 702 Q181 721 119 632Z')
pen('M143 564 Q128 636 222 672',4,copper)
pen('M86 571 Q56 509 106 451',5,ink)
pen('M59 516 Q53 478 80 452',3,ink)
pen('M208 643 C176 631 154 582 165 547',5,'FFE39C')
pen('M145 635 Q173 678 230 684',4,copper)
D(wash(411,741,'ED8B20','C05A18'),'M380 474 C287 505 257 562 267 641 L249 620 Q242 680 291 710 L273 720 Q313 749 423 721 L640 730 Q738 761 785 696 L764 701 Q805 663 784 594 L773 619 Q775 532 653 481Z',8)
D(amber,'M279 625 Q273 526 375 503 L360 676 Q309 684 279 625Z')
D('FFC342','M282 596 Q294 535 351 527 Q313 545 282 596Z')
D('F79D1D','M683 535 C756 547 784 622 749 671 L758 663 Q747 700 708 714 L671 695Z')
pen('M334 568 C292 607 315 658 348 684',5,brown)
pen('M697 563 C738 582 746 645 700 677',5,brown)
pen('M289 625 Q286 654 302 665',4,copper)
pen('M756 614 Q755 641 748 646',4,copper)
oval(387,768,101,21,'103F4E')
oval(611,794,105,21,'171C29')
// Far front paw, squarely planted.
D(wash(532,770,'E6871C','FFC546'),'M351 481 C308 523 322 599 347 640 L333 634 L356 698 C286 697 267 769 323 764 Q345 786 379 774 Q417 787 441 764 Q478 757 442 707 Q443 653 461 585Z',8)
D('C26013','M351 548 Q409 554 438 601 L416 723 L393 712 L397 692 L382 706 Q381 612 351 548Z')
D('FFE398','M353 633 L367 655 Q354 604 367 586 Q369 668 383 714 C352 696 308 738 308 749 Q283 718 361 701Z')
D('FFE9A8','M329 756 Q335 718 370 722 Q345 729 344 760Z')
pen('M322 767 Q314 738 345 725',5)
pen('M376 775 Q364 746 390 731',5)
pen('M442 717 Q430 703 414 702',4,brown)
pen('M337 577 Q333 593 348 611',4,brown)
// The paw on the right stretches across the torn piping.
D(wash(471,794,'C76618','FFB536'),'M587 537 Q666 450 694 514 Q728 569 674 640 L690 634 Q682 657 648 709 C724 714 744 787 699 789 Q678 818 632 807 Q595 823 564 799 Q502 793 556 726 L566 616Z',9)
D('CB641D','M583 572 Q656 541 686 536 C680 617 589 680 606 732 L555 748Z')
D('FFE08B','M555 737 Q593 690 649 717 L635 720 Q663 716 681 735 Q634 728 626 757 Q603 738 579 762 L584 749 Q564 755 549 780 Q537 763 555 737Z')
D('EE8822','M692 746 Q722 765 694 785 Q686 799 642 801 Q599 814 571 791 Q635 801 681 779Z')
pen('M565 800 Q553 763 589 746',6)
pen('M634 807 Q647 770 615 749',6)
pen('M699 789 Q710 751 669 741',5)
pen('M650 710 Q635 707 621 712',4,brown)
pen('M607 699 Q594 705 589 716',4,brown)
pen('M673 598 Q649 634 644 661',4,brown)
pen('M617 685 Q617 675 625 665',3,copper)
pen('M371 657 Q368 667 375 681',3,copper)
// The compressed tufts poke up between the toes.
tuft(668,810,24,12,-.24,3,6)
pen('M697 799 C720 792 724 805 739 793',3,ink)
// Layered ruff: asymmetric spear and hook shapes rather than a regular fringe.
D(wash(340,660,'F59A24','FDAC25'),'M383 321 Q376 418 310 470 L342 468 Q308 517 314 542 L341 521 Q333 571 387 613 L379 574 Q427 657 486 670 L472 641 Q519 675 524 696 Q565 667 568 633 L577 653 Q614 633 645 573 L640 605 Q683 584 698 509 L713 532 Q716 481 675 445 L704 454 Q654 401 642 332Z',8)
D('CE661A','M612 416 Q662 432 687 491 L664 478 Q693 553 647 590 L656 542 Q619 615 585 633 L573 606 L528 680 L480 626Z')
D(wash(426,678,'FFF2B9','FFD168'),'M376 418 Q362 461 344 485 L372 472 Q344 528 384 565 L381 532 Q416 597 450 606 L437 575 Q449 610 516 643 L531 675 Q562 630 555 599 L570 626 Q604 595 610 546 L619 569 Q653 529 638 467 L652 480 L618 411Z')
D('FFF4C6','M393 462 C382 529 423 560 456 568 L437 537 Q463 580 522 604 L538 627 L542 592 L575 556 Q499 574 453 469Z')
pen('M369 477 Q350 516 380 550',4,copper)
pen('M396 513 Q414 551 461 564',4,'D78329')
pen('M590 577 Q621 549 610 503',4,'CB6B25')
pen('M666 527 Q681 506 667 481',4,brown)
pen('M440 586 Q458 615 484 623',3,copper)
pen('M520 634 Q537 621 543 601',3,copper)
pen('M323 478 Q356 454 364 435',4,brown)
D('D36F19','M359 398 Q406 459 516 457 Q617 459 655 405 Q624 496 506 525 Q408 493 359 398Z')
// Coral webbing collar and a small, blank brass tag.
D('E94032','M352 349 Q491 445 658 342 L654 402 Q518 512 362 411Z',8)
L('M375 403 Q491 477 639 401',4,'FF8760')
for(let j=0;j<6;j++){
  const t=.025+j*.05
  const stitch=(v:number)=>[375+232*v+32*v*v,391+148*v-150*v*v]
  brush([stitch(t) as Point,stitch(t+.027) as Point],2.7,'FFBD85')
}
oval(506,451,10,18,'FFA527',5)
oval(506,482,29,30,'F2971A',6)
oval(504,478,24,24,'FFD357')
pen('M484 481 Q487 459 511 460',6,'FFF5BE')
oval(505,470,4,4,brown)

// Ears, skull and mask
D(wash(123,393,'D77217','A84015'),'M392 150 Q331 113 302 218 Q291 251 279 312 Q271 373 328 399 Q365 415 391 355Z',9)
D(wash(119,392,'E7881C','9B3815'),'M622 146 C674 115 710 156 721 206 C731 261 770 329 735 370 Q718 411 660 386 L631 325Z',9)
D(wash(89,378,'FFCE51','F18D1B'),'M352 230 C350 169 383 112 458 102 Q437 90 417 99 Q444 72 499 89 Q478 64 459 66 Q500 44 543 88 Q583 67 609 92 L577 100 C653 121 679 194 670 269 L688 252 Q700 291 663 321 L683 317 Q668 358 613 366 Q517 433 414 372 Q355 378 326 326 L356 332 Q330 302 337 266 L351 277Z',9)
D('FFE694','M365 209 Q378 132 473 114 L460 107 Q506 115 529 99 L508 79 Q532 89 538 101 Q564 89 582 91 L557 106 Q611 122 625 151 Q551 108 473 145 Q403 133 365 209Z')
D('E57A12','M594 117 C670 147 674 229 661 283 L681 267 Q673 305 638 323 L670 324 Q651 358 597 357 L568 335 Q655 212 594 117Z')
D('FFDD79','M365 288 Q375 316 423 313 L438 364 Q386 370 351 344 L377 346Z')
D('FFC648','M491 172 Q482 213 452 253 L526 270 Q503 216 512 165Z')
// The outer folds sweep down in front of the cheeks.
D(wash(155,376,'F09520','BB5014'),'M384 146 C339 127 319 182 303 227 C285 281 286 302 302 331 L309 308 Q306 354 339 374 C374 378 352 276 376 213 L394 170',7)
D('FFB637','M310 230 Q339 131 380 157 Q356 160 339 227 L329 218 Q308 261 300 306 Q290 278 310 230Z')
D('923916','M323 304 Q320 259 348 211 Q330 292 345 346 L351 300 Q358 370 337 368 Q315 353 316 329Z')
pen('M341 192 Q302 263 313 299',4,brown)
pen('M326 297 Q323 324 337 341',4,brown)
D(wash(143,390,'EA8A21','B64913'),'M632 154 Q667 116 696 166 Q717 200 729 270 Q749 338 711 360 L715 340 Q696 395 669 382 Q649 373 657 313 Q663 246 638 206 Q628 182 632 154Z',7)
D('FFB32E','M638 160 Q687 111 707 220 L691 203 L703 246 Q674 177 638 160Z')
D('903717','M651 197 Q687 232 687 303 L680 285 Q666 340 685 361 Q692 342 692 306 L700 329 Q717 306 715 267 Q742 346 712 353 L715 340 Q696 389 670 378 Q652 370 661 303 Q664 230 651 197Z')
pen('M674 185 Q719 242 707 310',5,brown)
pen('M695 225 Q708 254 700 271',3,brown)
pen('M674 350 Q666 331 674 294',4,brown)
pen('M390 163 Q413 120 463 115',3,copper)
pen('M522 118 Q535 126 566 118',3,'D77516')

// Expression: hold the viewer's gaze under the same uneven lids.

D('DF7119','M381 239 Q384 191 426 192 Q475 192 479 241 L450 265 L407 256Z')
D('E47A19','M530 229 Q545 182 592 189 Q631 193 633 232 L607 259 L541 248Z')
D('FFDD72','M382 211 Q400 148 451 169 Q468 179 453 187 Q410 178 382 211Z')
D('FFE183','M545 172 Q573 134 608 165 Q625 186 600 181 Q571 164 545 172Z')
pen('M392 195 Q411 174 457 185',10,ink)
pen('M543 176 C558 137 602 136 619 172',11,ink)
pen('M559 144 Q579 129 598 141',2.5,copper)
pen('M466 155 Q483 168 505 156',3,'D57919')
function eye(x:number,y:number,slant:number){
  const local=(s:string):Point[]=>path(s).map(([u,v])=>[x+u,y+v+slant*u])
  shape(local('M-40 0 C-36 -37 29 -39 36 -6 Q41 26 6 29 Q-27 30 -40 0Z'),milk,5.5)
  shape(local('M-37 0 Q-4 -10 32 3 Q22 -29 -5 -26 Q-29 -23 -37 0Z'),'ECD5B5')
  const gaze = x + (x < 500 ? 3 : -4)
  oval(gaze,y+3,18.7,21.8,'A44C19',4,ink)
  oval(gaze,y+3,14.7,18,'251B23')
  oval(gaze+4,y-4,5,5,'FFFFFF')
  oval(gaze-8,y+12,2.5,2.5,'FFD273')
  const lid=x<500?'M-45 3 C-30 -19 18 -20 40 -8':'M-44 -3 C-29 -21 16 -31 42 -4'
  const sweep=local(lid)
  fill([...sweep,[x+35,y-23],[x+9,y-39],[x-31,y-31]],'F49B29')
  brush(sweep,9,ink,false,true)
  brush(local('M-27 25 Q-10 40 9 32'),3,brown,false,true)
}
eye(428,235,.045);eye(581,228,-.09)
pen('M388 247 Q377 248 372 243',3,brown)
pen('M620 236 Q636 234 639 227',3,brown)
D('E97624','M371 276 Q390 258 417 278 Q401 301 378 296Z')
D('EE8321','M594 269 Q626 248 642 269 Q621 286 602 285Z')
pen('M382 222 Q403 208 439 214',3,brown)
pen('M544 206 Q569 186 601 197',3,brown)
for(const x of [378,388,398,611,621,631])pen(`M${x} ${x<400?289:279} L${x+6} ${x<400?278:268}`,2.6,brown)
// Chin and jowls
D('974118','M389 336 Q425 446 538 421 Q600 412 616 328Z')
D('FFDA71','M397 329 Q420 415 509 408 Q589 404 606 323Z',7)
D(butter,'M441 367 Q465 403 514 401 Q547 397 564 370Z')
D(wash(243,371,'FFE68B','FFF1BF'),'M398 329 C398 283 433 276 463 250 Q497 218 536 250 C568 274 599 269 608 314 Q593 377 505 350 Q430 387 398 329Z')
D('FFF8DA','M403 329 Q409 285 470 277 Q446 295 445 317 Q423 308 403 329Z')
D('F9C053','M504 345 Q546 362 596 325 Q581 339 544 339 L512 314Z')
pen('M396 331 C389 300 419 284 439 278',4,brown)
pen('M557 266 Q598 269 608 310',4,brown)
pen('M468 246 Q497 217 530 243',4,'DB831F')
L('M501 308 Q498 335 505 350',6)
L('M392 331 C413 355 462 370 505 350 C537 365 592 353 610 311',7)
pen('M383 340 Q389 321 404 327',6)
pen('M594 308 Q609 301 620 318',6)
pen('M466 377 Q506 391 542 374',4,brown)
for(const [x,y] of [[427,313],[446,324],[432,332],[559,310],[574,318],[552,327]])oval(x,y,3,2.7,brown)
// A broad black nose with two inset nostrils and a cool broken reflection.
D('CE731E','M444 284 Q464 351 510 337 Q544 330 553 279Z')
D(wash(254,320,'453039','211922'),'M445 275 C448 242 545 237 552 268 Q557 291 516 315 Q504 327 486 316 Q449 302 445 275Z',7,'201822')
D('72535A','M452 272 Q463 246 525 255 Q554 259 538 270 Q494 257 452 272Z')
pen('M464 265 Q484 255 506 258',5,'FFE9C7')
D('140F19','M455 280 Q476 269 483 297 Q465 295 455 280Z')
D('140F19','M515 295 Q519 267 544 276 Q536 291 515 295Z')
pen('M482 297 Q479 283 462 280',2.7,'BD8582')
pen('M515 295 Q523 277 537 278',2.7,'BD8582')
pen('M499 305 L501 317',3,'905B44')

// Incriminating evidence, from the mouth to the floating mote.
tuft(618,331,33,23,.43,4.4,7)
tuft(645,351,18,22,-.5,3.8,6)
L('M645 364 Q655 374 647 389 Q642 401 656 402',2.6,ink)
oval(596,348,5,5,chalk,2.3)
oval(654,320,5.4,4.9,chalk,2)
// A single feather-light wisp in the line of sight, with a hooked tip.
// Leave negative space between this wisp and the tip of the ear.
D(ice,'M773 290 Q791 293 791 277 C790 265 799 258 810 258 C809 243 833 235 841 249 Q861 230 870 252 Q877 262 864 272 C870 287 853 301 838 296 Q822 316 806 303 Q786 309 773 290Z',4.6)
D(chalk,'M779 293 Q794 295 793 277 C792 265 803 259 812 261 C811 245 832 237 841 253 Q859 232 868 254 Q873 264 861 268 Q862 286 839 281 Q829 299 808 291 Q798 302 779 293Z')
pen('M799 281 Q805 266 817 272 Q821 250 840 260',2.9,shade)
pen('M857 240 Q872 226 881 248',2.7,ink)
pen('M764 75 C830 77 878 129 820 152 C751 180 757 109 810 136 Q871 168 792 225',3.6,ink)
pen('M849 166 Q851 182 831 197',3.2,ink)
pen('M876 265 Q866 302 836 316',3.5,teal)
fleck(777,330,10,.4)
fleck(810,350,6,-.4)
// Two tiny whisker-fine accents bring the glance back to the evidence.
pen('M755 313 Q764 305 774 304',3,ink)
pen('M753 259 Q765 261 773 270',3,ink)
// Broken cotton banks at the base of the sofa
oval(165,958,177,21,'BF7652')
oval(879,975,177,22,'BB6B50')
tuft(54,934,107,43,.1,5,10)
tuft(142,877,62,71,.3,5,9)
tuft(211,925,85,41,.07,5,9)
tuft(89,949,76,32,.1,4,8)
tuft(844,880,91,70,.55,6,10)
tuft(933,925,126,61,-.13,5.5,10)
tuft(792,937,104,46,.27,5.5,10)
tuft(709,959,54,30,-.19,4.3)
for(const [x,y,r,t] of [[41,829,15,.15],[340,898,18,.4],[420,859,9,-.1],[969,810,18,-.6],
  [289,990,22,-.4],[393,954,29,.21],[427,964,11,.15],[603,973,18,.64],[524,1007,10,.5],[926,991,23,-.2]]){
  if(y>935)oval(x-3,y+r*.68,r*1.27,r*.26,'C17B5C')
  fleck(x,y,r,t)
}
L('M320 981 C340 959 355 987 374 985 Q387 979 372 976 Q363 975 369 983',2.3,brown)
// Wisps clinging to the ruptured seams and a loose strand of the weave.
pen('M887 790 C893 834 929 814 909 799 Q902 796 900 810',2.8,teal)
pen('M255 815 C285 829 296 862 264 866 Q248 865 258 853',3,teal)
pen('M355 957 Q351 937 330 942',2.7,brown)
pen('M934 543 Q974 507 985 547',3.4,ink)
pen('M747 487 C760 465 787 480 779 490',2.6,shade)
// A light, staggered screen in the cloth shadows. Preserve all ink edges.
for(let y=307;y<897;y+=6){
  for(let x=2+(y%12<6?3:0);x<1024;x+=6){
    const p=sheet[y*S*N+x*S], r=p>>16,g=(p>>8)&255,b=p&255
    if(r<39 && g>71 && g<123 && b>=g && (x<305||x>719)){
      disk(x,y,Math.min(.8,(123-g)*.035),((r+15)<<16)|((g+22)<<8)|(b+20))
    }
  }
}

const output=process.env.MAKEFUN_OUTPUT_DIR || '/output'
const bytes=png()
if(bytes.length>=1048576)throw Error('Image over the competition limit')
mkdirSync(output,{recursive:true})
writeFileSync(join(output,'entry.png'),bytes,{mode:0o644})
