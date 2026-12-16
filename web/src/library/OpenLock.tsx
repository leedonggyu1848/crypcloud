// Swing the shackle outside the body so the gap survives at 16px.
export function OpenLock() {
  return (
    <svg
      aria-hidden="true"
      width="24"
      height="24"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
    >
      <rect x="2" y="11" width="14" height="11" rx="2" />
      <path d="M12 11V7a5 5 0 0 1 10 0v2" />
    </svg>
  );
}
