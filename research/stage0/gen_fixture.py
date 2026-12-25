# Generates a small synthetic SATB MusicXML fixture (original material, not Byrd).
# Usage: gen_fixture.py OUT [REPEATS]  (REPEATS > 1 repeats the 4 bars, for layout tests)
import sys
REPEATS = int(sys.argv[2]) if len(sys.argv) > 2 else 1
parts = {
 # (name, abbr, clef(sign,line,octchange), notes) ; note = (step,alter,octave,dur_in_eighths,type,lyric,syllabic,tie) or ('rest',dur,type)
 'S': ('Soprano','S',('G',2,0),[
   [('G',0,4,4,'half','A','begin',None),('A',0,4,4,'half','ve','end',None)],
   [('B',0,4,2,'quarter','ve','begin',None),('C',0,5,2,'quarter','rum','end',None),('D',0,5,4,'half','cor','begin',None)],
   [('C',0,5,4,'half','pus','end',None),('rest',4,'half')],
   [('B',0,4,8,'whole','na','single',None)]]),
 'A': ('Alto','A',('G',2,0),[
   [('D',0,4,4,'half','A','begin',None),('rest',4,'half')],
   [('G',0,4,2,'quarter','ve','begin',None),('E',0,4,2,'quarter','rum','end',None),('F',1,4,4,'half','cor','begin',None)],
   [('E',0,4,2,'quarter','pus','end',None),('F',1,4,1,'eighth',None,None,None),('G',0,4,1,'eighth',None,None,None),('rest',4,'half')],
   [('G',0,4,8,'whole','na','single',None)]]),
 'T': ('Tenor','T',('G',2,-1),[
   [('B',0,3,4,'half','A','begin',None),('C',0,4,4,'half','ve','end',None)],
   [('D',0,4,4,'half','ve','begin',None),('A',0,3,4,'half','rum','end','start')],
   [('A',0,3,4,'half',None,None,'stop'),('rest',4,'half')],
   [('D',0,4,8,'whole','na','single',None)]]),
 'B': ('Bass','B',('F',4,0),[
   [('G',0,2,6,'half','A','begin',None),('F',1,2,2,'quarter','ve','end',None)],
   [('G',0,2,8,'whole','ve','single',None)],
   [('A',0,2,3,'quarter','cor','begin',None),('B',0,2,1,'eighth','pus','end',None),('rest',4,'half')],
   [('G',0,2,8,'whole','na','single',None)]]),
}
out=['<?xml version="1.0" encoding="UTF-8"?>',
'<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 4.0 Partwise//EN" "http://www.musicxml.org/dtds/partwise.dtd">',
'<score-partwise version="4.0">','<work><work-title>Chorus synthetic SATB fixture</work-title></work>',
'<identification><creator type="composer">Chorus project (synthetic test material)</creator><rights>CC0-1.0</rights></identification>','<part-list>']
for k,(n,a,c,_) in parts.items():
  out.append(f'<score-part id="P{k}"><part-name>{n}</part-name><part-abbreviation>{a}</part-abbreviation><midi-instrument id="P{k}-I1"><midi-program>53</midi-program></midi-instrument></score-part>')
out.append('</part-list>')
for k,(n,a,c,meas) in parts.items():
  out.append(f'<part id="P{k}">')
  for i,m in enumerate(meas*REPEATS,1):
    out.append(f'<measure number="{i}">')
    if i==1:
      s,l,o=c
      out.append(f'<attributes><divisions>2</divisions><key><fifths>1</fifths></key><time><beats>4</beats><beat-type>4</beat-type></time><clef><sign>{s}</sign><line>{l}</line>'+(f'<clef-octave-change>{o}</clef-octave-change>' if o else '')+'</clef></attributes>')
      if k=='S': out.append('<direction placement="above"><direction-type><metronome><beat-unit>quarter</beat-unit><per-minute>72</per-minute></metronome></direction-type><sound tempo="72"/></direction>')
    if i==3 and k=='S': out.append('<direction placement="above"><direction-type><words>rit.</words></direction-type><sound tempo="60"/></direction>')
    for nt in m:
      if nt[0]=='rest':
        out.append(f'<note><rest/><duration>{nt[1]}</duration><voice>1</voice><type>{nt[2]}</type></note>'); continue
      st,al,oc,du,ty,ly,sy,tie=nt
      x=f'<note><pitch><step>{st}</step>'+(f'<alter>{al}</alter>' if al else '')+f'<octave>{oc}</octave></pitch><duration>{du}</duration>'
      if tie: x+=f'<tie type="{tie}"/>'
      x+=f'<voice>1</voice><type>{ty}</type>'
      if du in (3,6): x+='<dot/>'
      if tie: x+=f'<notations><tied type="{tie}"/></notations>'
      if ly: x+=f'<lyric number="1"><syllabic>{sy}</syllabic><text>{ly}</text></lyric>'
      out.append(x+'</note>')
    if i==4*REPEATS: out.append('<barline location="right"><bar-style>light-heavy</bar-style></barline>')
    out.append('</measure>')
  out.append('</part>')
out.append('</score-partwise>')
open(sys.argv[1],'w').write('\n'.join(out)+'\n')
