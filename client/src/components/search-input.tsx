import { Search } from "lucide-react";
import { useEffect, useEffectEvent, useState } from "react";
import { Input } from "@/components/ui/input";

const SEARCH_DELAY_MS = 300;

/** A search box that reports its text after the user stops typing. */
export function SearchInput(props: {
  label: string;
  /** The text that the page now searches for. */
  value: string | undefined;
  onSearch: (value: string | undefined) => void;
  autoFocus?: boolean;
}) {
  const { value } = props;
  const [searchText, setSearchText] = useState(value ?? "");
  const search = useEffectEvent(props.onSearch);

  // Follow the URL when it changes from outside the text box, for example on "Back".
  useEffect(() => {
    setSearchText((current) => (current.trim() === (value ?? "") ? current : (value ?? "")));
  }, [value]);

  useEffect(() => {
    const nextValue = searchText.trim() || undefined;
    if (nextValue === value) return;
    const timer = setTimeout(() => search(nextValue), SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [searchText, value]);

  return (
    <div className="relative">
      <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-brand-teal" />
      <Input
        type="search"
        aria-label={props.label}
        placeholder={props.label}
        className="h-11 pl-9 text-base"
        value={searchText}
        onChange={(event) => setSearchText(event.target.value)}
        autoFocus={props.autoFocus}
      />
    </div>
  );
}
