import { USER_ROLES, type UserRole } from "@server/types";
import { Button } from "@shared/ui/Button";
import { Select, type SelectOption } from "@shared/ui/Select";
import { TextInput } from "@shared/ui/TextInput";
import styles from "./UsersFilters.module.scss";

export type RoleFilter = UserRole | "all";

const ROLE_OPTIONS: readonly (string | SelectOption)[] = [
  { value: "all", label: "all" },
  ...USER_ROLES,
];

interface UsersFiltersProps {
  query: string;
  roleFilter: RoleFilter;
  onQueryChange: (value: string) => void;
  onRoleChange: (value: RoleFilter) => void;
  onClear: () => void;
}

export function UsersFilters({ query, roleFilter, onQueryChange, onRoleChange, onClear }: UsersFiltersProps) {
  const filtersActive = query.trim().length > 0 || roleFilter !== "all";

  return (
    <div className={styles.filters} role="search">
      <TextInput
        className={styles.search}
        size="sm"
        label="search login"
        type="search"
        value={query}
        spellCheck={false}
        autoComplete="off"
        placeholder="part of a login"
        onChange={(event) => onQueryChange(event.target.value)}
      />

      <Select
        className={styles.role}
        size="sm"
        label="role"
        options={ROLE_OPTIONS}
        value={roleFilter}
        onChange={(value) => onRoleChange(value as RoleFilter)}
      />

      {filtersActive ? <Button size="sm" onClick={onClear}>clear</Button> : null}
    </div>
  );
}