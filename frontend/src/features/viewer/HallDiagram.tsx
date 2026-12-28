const roof = (
  <>
    <path d="M13 6q11 1 22 0M15 6Q11 14 3 12q4 5 21 5t21-5q-8 2-12-6" />
    <path d="M17 7q-1 5-5 7m9-7-2 8m5-8v9m3-9 2 8m2-8q1 5 5 7" />
  </>
);
const columns = (
  <>
    <path d="M7 33h34M5 35h38M10 17v15m28-15v15M18 18v14m12-14v14M9 20h30" />
    <path d="M20 32V22h8v10m-4-10v10" />
  </>
);

/** Small front-elevation drawings for the five states of the Study animation. */
export function HallDiagram({ layer }: { layer: number }) {
  return (
    <svg className="hall-diagram" viewBox="0 0 48 40" stroke="currentColor" fill="none"
      strokeWidth="1.5" strokeLinejoin="round" strokeLinecap="round" aria-hidden>
      {layer === 0 && <>{roof}{columns}</>}
      {layer === 1 && (
        <path d="M5 5h38M8 6v28m3-28v28m26-28v28m3-28v28M5 35h38M11 11h26M11 15h26M18 12v2m12-2v2M15 25h18m-16 0v8m14-8v8m-14-5h14m-12-3v-3h5v3m4-1v-4m-2 0h4" />
      )}
      {layer === 2 && (
        <>
          <path strokeDasharray="2 3" d="M4 9q11 1 15-6h10q4 7 15 6" />
          <path d="M5 16h38m-34 0 12-6h6l12 6M18 12v4m12-4v4m-9-6v6m6-6v6" />
          {columns}
        </>
      )}
      {layer === 3 && (
        <>
          <g transform="translate(0 -2)">{roof}</g>
          <path d="M7 19h34m-30 1v2m7-2v2m12-2v2m7-2v2M10 26v5m8-5v5m12-5v5m8-5v5M5 36h38" />
        </>
      )}
      {layer === 4 && (
        <path d="M3 6h42m-39 0v4h36V6M9 11l4 6h22l4-6m-19 0v6m8-6v6M6 17h36l-1 4H7l-1-4Zm6 4 5 6h14l5-6m-16 0v6m8-6v6M15 27v4h18v-4m-13 4v5m8-5v5M11 3v3m13-3v3m13-3v3" />
      )}
    </svg>
  );
}
