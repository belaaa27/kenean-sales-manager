export function OfflineBanner({ isOnline }: { isOnline: boolean }) {
  if (isOnline) return null;
  return (
    <div
      role="alert"
      className="bg-amber-900 text-amber-50 text-xs sm:text-sm px-4 py-2.5 text-center font-medium"
    >
      You are offline. Financial and stock entries require an active connection
      to prevent duplicate or conflicting records.
    </div>
  );
}
