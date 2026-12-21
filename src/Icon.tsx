const paths = {
  board: 'M3 4h18v13H3z M6 20h12 M12 17v3 M7 13l4-5 3 3 3-4 M16 14h2',
  book: 'M12 6Q7 3 2 5v14q5-2 10 1 5-3 10-1V5Q17 3 12 6v14',
  globe: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0 M2 12h20 M12 2q-8 10 0 20 8-10 0-20',
  sound: 'M3 9h4l5-4v14l-5-4H3z M16 8q4 4 0 8 M19 5q7 7 0 14',
  mute: 'M3 9h4l5-4v14l-5-4H3z M16 10l5 5 M21 10l-5 5',
  prev: 'M5 5v14 M19 5L8 12l11 7Z',
  next: 'M19 5v14 M5 5l11 7-11 7Z',
  play: 'M6 4l13 8-13 8Z',
  pause: 'M6 5h3v14H6z M15 5h3v14h-3z',
  replay: 'M3 11a9 9 0 1 1 2 7 M3 4v7h7',
  sun: 'M17 12a5 5 0 1 1-10 0 5 5 0 0 1 10 0 M12 2v1 M12 21v1 M2 12h1 M21 12h1 M5 5l1 1 M18 18l1 1 M5 19l1-1 M18 6l1-1',
  hand: 'M6 13V6a1.5 1.5 0 0 1 3 0v5-7a1.5 1.5 0 0 1 3 0v7-8a1.5 1.5 0 0 1 3 0v8-6a1.5 1.5 0 0 1 3 0v10c0 4-2.5 7-7 7-3 0-5-2-6-4l-3-6c-1-2 1-3 2-2l2 3Z',
  copy: 'M9 8h11v13H9z M15 5V3H4v13h2',
  close: 'M6 6l12 12 M18 6L6 18',
  minus: 'M5 12h14',
  plus: 'M12 5v14 M5 12h14',
  down: 'M7 10l5 5 5-5',
};

export default function Icon({ name, size = 18 }: { name: keyof typeof paths; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill={name === 'play' || name === 'pause' ? 'currentColor' : 'none'}
      stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={paths[name]} />
    </svg>
  );
}
