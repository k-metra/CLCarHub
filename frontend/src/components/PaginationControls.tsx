type PaginationControlsProps = {
  currentPage: number;
  lastPage: number;
  perPage: number;
  total: number;
  itemLabel: string;
  onPageChange: (page: number) => void;
};

export function PaginationControls({
  currentPage,
  lastPage,
  perPage,
  total,
  itemLabel,
  onPageChange,
}: PaginationControlsProps) {
  const firstItem = total === 0 ? 0 : (currentPage - 1) * perPage + 1;
  const lastItem = Math.min(currentPage * perPage, total);

  return (
    <nav
      className="flex flex-wrap items-center justify-between gap-3 border-t border-black/10 p-4 text-xs text-[#777]"
      aria-label={`${itemLabel} pagination`}
    >
      <span>
        Showing {firstItem} to {lastItem} of {total} {itemLabel}
      </span>
      <div className="flex items-center gap-1">
        <button
          type="button"
          className="h-8 w-8 cursor-pointer border border-black/10 disabled:cursor-not-allowed disabled:opacity-40"
          disabled={currentPage <= 1}
          onClick={() => onPageChange(currentPage - 1)}
          aria-label={`Previous ${itemLabel} page`}
        >
          ‹
        </button>
        <span className="px-2 font-semibold text-[#555]">
          {currentPage} / {lastPage}
        </span>
        <button
          type="button"
          className="h-8 w-8 cursor-pointer border border-black/10 disabled:cursor-not-allowed disabled:opacity-40"
          disabled={currentPage >= lastPage}
          onClick={() => onPageChange(currentPage + 1)}
          aria-label={`Next ${itemLabel} page`}
        >
          ›
        </button>
      </div>
    </nav>
  );
}
