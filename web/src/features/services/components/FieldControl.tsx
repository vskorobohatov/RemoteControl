import type { JSX } from "react";
import type { FieldSpec } from "@server/types";
import { Select } from "@shared/ui/Select";
import { PasswordInput, TextInput } from "@shared/ui/TextInput";
import styles from "./FieldControl.module.scss";

export interface FieldControlProps {
  field: FieldSpec;
  value: string;
  disabled: boolean;
  onChange: (value: string) => void;
}

/** The value a field starts with when neither this browser nor the last start decided one. */
export function initialFieldValue(field: FieldSpec): string {
  return field.kind === "toggle" ? (field.default ?? "false") : (field.default ?? "");
}

function SelectControl({ field, value, disabled, onChange }: FieldControlProps) {
  return (
    <Select
      className={styles.fieldControl}
      size="md"
      label={field.label}
      options={field.options}
      value={value}
      disabled={disabled}
      onChange={onChange}
    />
  );
}

function SecretControl({ field, value, disabled, onChange }: FieldControlProps) {
  return (
    <PasswordInput
      className={styles.fieldControl}
      size="md"
      label={`${field.label}${field.env === null ? "" : ` · ${field.env}`}`}
      disabled={disabled}
      value={value}
      autoComplete="off"
      onChange={(event) => onChange(event.target.value)}
    />
  );
}

function TextInputControl({ field, value, disabled, onChange }: FieldControlProps) {
  return (
    <TextInput
      className={styles.fieldControl}
      size="md"
      label={field.label}
      disabled={disabled}
      value={value}
      autoComplete="off"
      onChange={(event) => onChange(event.target.value)}
    />
  );
}

function IntInputControl({ field, value, disabled, onChange }: FieldControlProps) {
  return (
    <TextInput
      className={styles.fieldControl}
      size="md"
      label={field.label}
      type="number"
      disabled={disabled}
      value={value}
      autoComplete="off"
      onChange={(event) => onChange(event.target.value)}
    />
  );
}

function ToggleControl({ field, value, disabled, onChange }: FieldControlProps) {
  return (
    <label className={styles.toggle}>
      <input
        type="checkbox"
        checked={value === "true"}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked ? "true" : "false")}
      />
      {field.label}
    </label>
  );
}

/* A new field kind in the services file needs one entry here and nothing else;
   an unknown kind renders nothing so an older dashboard still shows the service. */
const CONTROLS: Record<FieldSpec["kind"], (props: FieldControlProps) => JSX.Element> = {
  select: SelectControl,
  secret: SecretControl,
  text: TextInputControl,
  int: IntInputControl,
  toggle: ToggleControl,
};

export function FieldControl(props: FieldControlProps) {
  const control = CONTROLS[props.field.kind];
  return control ? control(props) : null;
}
