import { SearchIcon } from "lucide-react";

import { TextInput, TextInputGroup, TextInputIcon } from "./TextInput";

/** The search field of a list page's header. An empty field is `null`. */
export function SearchInput(props: {
  placeholder: string;
  value: string | null;
  onChange: (value: string | null) => void;
}) {
  const { placeholder, value, onChange } = props;
  return (
    <TextInputGroup className="w-64 max-md:w-full">
      <TextInputIcon>
        <SearchIcon />
      </TextInputIcon>
      <TextInput
        type="search"
        placeholder={placeholder}
        scale="sm"
        value={value ?? ""}
        onChange={(event) => onChange(event.target.value || null)}
      />
    </TextInputGroup>
  );
}
