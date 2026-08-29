// REL-25: Add the Relay mark to the page header.
// Renders the Relay logo mark as an inline SVG, three bars stacked evenly.
// Covers the mark itself, placement beside the wordmark is in route.tsx.
export function RelayMark() {
  return (
    <svg
      width={19}
      height={19}
      viewBox="0 0 19 19"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
    >
      <rect x="0" y="1" width="19" height="4" fill="#5E6AD2" />
      <rect x="0" y="7.5" width="8" height="4" fill="#5E6AD2" />
      <rect x="11" y="7.5" width="8" height="4" fill="#5E6AD2" />
      <rect x="0" y="14" width="19" height="4" fill="#5E6AD2" />
    </svg>
  )
}
