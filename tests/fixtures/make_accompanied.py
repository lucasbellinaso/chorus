"""Writes satb-piano-violin.musicxml: the SATB fixture plus a piano on two
staves (chords, two voices on the upper staff) and a violin. Original test
material, CC0 1.0. Run: python3 tests/fixtures/make_accompanied.py"""
import pathlib
import re

here = pathlib.Path(__file__).parent
src = (here / 'satb-synthetic.musicxml').read_text(encoding='utf-8')


def note(step, octave, dur, kind, staff, voice, chord=False, alter=0):
    pitch = f'<step>{step}</step>' + (f'<alter>{alter}</alter>' if alter else '') + f'<octave>{octave}</octave>'
    return (f'<note>{"<chord/>" if chord else ""}<pitch>{pitch}</pitch><duration>{dur}</duration>'
            f'<voice>{voice}</voice><type>{kind}</type><staff>{staff}</staff></note>')


def rest(dur, kind, staff, voice):
    return f'<note><rest/><duration>{dur}</duration><voice>{voice}</voice><type>{kind}</type><staff>{staff}</staff></note>'


def chord(pitches, dur, kind, staff, voice):
    return ''.join(note(s, o, dur, kind, staff, voice, chord=i > 0, alter=a) for i, (s, o, a) in enumerate(pitches))


# divisions = 2 (quarter = 2); each bar = 8.
G = [('G', 3, 0), ('B', 3, 0), ('D', 4, 0)]
D7 = [('F', 3, 1), ('A', 3, 0), ('C', 4, 0)]
C = [('E', 3, 0), ('G', 3, 0), ('C', 4, 0)]
bars = [
    # upper staff: voice 1 chords, voice 2 a moving line; lower staff: bass
    chord(G, 8, 'whole', 1, 1) + '<backup><duration>8</duration></backup>'
    + note('D', 5, 4, 'half', 1, 2) + note('B', 4, 4, 'half', 1, 2) + '<backup><duration>8</duration></backup>'
    + note('G', 2, 8, 'whole', 2, 5),
    chord(C, 4, 'half', 1, 1) + chord(D7, 4, 'half', 1, 1) + '<backup><duration>8</duration></backup>'
    + rest(8, 'whole', 1, 2) + '<backup><duration>8</duration></backup>'
    + note('C', 3, 4, 'half', 2, 5) + note('D', 3, 4, 'half', 2, 5),
    chord(G, 4, 'half', 1, 1) + rest(4, 'half', 1, 1) + '<backup><duration>8</duration></backup>'
    + note('G', 2, 6, 'half', 2, 5).replace('<type>half</type>', '<type>half</type><dot/>') + note('A', 2, 2, 'quarter', 2, 5),
    chord(G, 8, 'whole', 1, 1) + '<backup><duration>8</duration></backup>' + note('G', 2, 8, 'whole', 2, 5),
]
first_attr = ('<attributes><divisions>2</divisions><key><fifths>1</fifths></key><time><beats>4</beats><beat-type>4</beat-type></time>'
              '<staves>2</staves><clef number="1"><sign>G</sign><line>2</line></clef><clef number="2"><sign>F</sign><line>4</line></clef></attributes>')
piano = '<part id="PPNO">' + ''.join(
    f'<measure number="{i + 1}">{first_attr if i == 0 else ""}{b}</measure>' for i, b in enumerate(bars)) + '</part>'

violin_notes = [
    [('B', 4, 4, 'half'), ('D', 5, 4, 'half')],
    [('E', 5, 2, 'quarter'), ('D', 5, 2, 'quarter'), ('C', 5, 4, 'half')],
    [('B', 4, 8, 'whole')],
    [('G', 4, 8, 'whole')],
]
violin_attr = ('<attributes><divisions>2</divisions><key><fifths>1</fifths></key><time><beats>4</beats><beat-type>4</beat-type></time>'
               '<clef><sign>G</sign><line>2</line></clef></attributes>')
violin = '<part id="PVLN">' + ''.join(
    f'<measure number="{i + 1}">{violin_attr if i == 0 else ""}'
    + ''.join(f'<note><pitch><step>{s}</step><octave>{o}</octave></pitch><duration>{d}</duration><voice>1</voice><type>{k}</type></note>' for s, o, d, k in bar)
    + '</measure>' for i, bar in enumerate(violin_notes)) + '</part>'

score_parts = ('<score-part id="PVLN"><part-name>Violin</part-name><part-abbreviation>Vln.</part-abbreviation>'
               '<midi-instrument id="PVLN-I1"><midi-program>41</midi-program></midi-instrument></score-part>'
               '<score-part id="PPNO"><part-name>Piano</part-name><part-abbreviation>Pno.</part-abbreviation>'
               '<midi-instrument id="PPNO-I1"><midi-program>1</midi-program></midi-instrument></score-part>')
out = src.replace('</part-list>', score_parts + '</part-list>')
out = out.replace('</score-partwise>', violin + piano + '</score-partwise>')
out = re.sub(r'<work-title>[^<]*</work-title>', '<work-title>Chorus synthetic SATB with piano and violin</work-title>', out)
(here / 'satb-piano-violin.musicxml').write_text(out, encoding='utf-8')
print('wrote', here / 'satb-piano-violin.musicxml')
