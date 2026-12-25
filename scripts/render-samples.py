#!/usr/bin/env python3
# Renders public/samples/ from MuseScore_General ("MS Basic.sf3" from the
# MuseScore repository, share/sound) with FluidSynth and ffmpeg. Usage:
#   SF='/path/to/MS Basic.sf3' python3 scripts/render-samples.py [piano|choir|organ|strings|all]
# Output goes to ./out/<kind>/; copy it to public/samples/.
import struct, subprocess, sys, os
SF = os.environ.get('SF', 'MS Basic.sf3')
def vlq(n):
    b=[n&0x7f]; n>>=7
    while n: b.append((n&0x7f)|0x80); n>>=7
    return bytes(reversed(b))
def midi(program, note, vel, hold_ticks, tail_ticks):
    # 480 ticks per quarter, 120 bpm -> 960 ticks per second
    ev = b''
    ev += vlq(0)+bytes([0xC0, program])
    ev += vlq(0)+bytes([0xB0, 7, 127])   # channel volume
    ev += vlq(0)+bytes([0xB0, 11, 127])  # expression
    ev += vlq(0)+bytes([0xB0, 91, 0])    # reverb off
    ev += vlq(0)+bytes([0xB0, 93, 0])    # chorus off
    ev += vlq(10)+bytes([0x90, note, vel])
    ev += vlq(hold_ticks)+bytes([0x80, note, 0])
    ev += vlq(tail_ticks)+b'\xff\x2f\x00'
    trk = b'MTrk'+struct.pack('>I', len(ev))+ev
    return b'MThd'+struct.pack('>IHHH', 6, 0, 1, 480)+trk
NAMES=['C','Db','D','Eb','E','F','Gb','G','Ab','A','Bb','B']
def name(n): return f"{NAMES[n%12]}{n//12-1}"
def render(inst, program, lo, hi, step, hold_s, tail_s, vel, out):
    os.makedirs(out, exist_ok=True)
    for n in range(lo, hi+1, step):
        open('/tmp/n.mid','wb').write(midi(program, n, vel, int(hold_s*960), int(tail_s*960)))
        wav=f'/tmp/{inst}-{n}.wav'
        subprocess.run(['fluidsynth','-ni','-q','-g','1.0','-R','0','-C','0','-r','44100','-F',wav,SF,'/tmp/n.mid'],check=True,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
    # One gain for the whole instrument (keeps the notes balanced): peak at -3 dB.
    peak=-99.0
    for n in range(lo, hi+1, step):
        r=subprocess.run(['ffmpeg','-i',f'/tmp/{inst}-{n}.wav','-af','volumedetect','-f','null','-'],capture_output=True,text=True).stderr
        peak=max(peak,float(r.split('max_volume:')[1].split('dB')[0]))
    gain=-3.0-peak
    total=hold_s+tail_s
    for n in range(lo, hi+1, step):
        wav=f'/tmp/{inst}-{n}.wav'
        mp3=f'{out}/{name(n)}.mp3'
        af='silenceremove=start_periods=1:start_threshold=-70dB,volume=%gdB,atrim=0:%g,afade=t=out:st=%g:d=0.3'%(gain,total,total-0.3)
        subprocess.run(['ffmpeg','-y','-loglevel','error','-i',wav,'-ac','1','-af',af,'-b:a','64k',mp3],check=True)
        os.remove(wav)
    print(inst, len(os.listdir(out)), 'files, gain', round(gain,1))
which=sys.argv[1] if len(sys.argv)>1 else 'all'
base='out'
if which in('all','piano'): render('piano',0,21,108,3,2.2,0.6,90,f'{base}/piano')
if which in('all','choir'): render('choir',52,36,84,3,5.0,0.5,100,f'{base}/choir')
if which in('all','organ'): render('organ',19,24,96,3,5.0,0.4,100,f'{base}/organ')
if which in('all','clarinet'): render('clarinet',71,36,96,3,5.0,0.4,100,f'{base}/clarinet')
if which in('all','strings'): render('strings',48,28,100,3,5.0,0.5,100,f'{base}/strings')
