import { Actions } from "@shared/ui/Actions";
import { Button } from "@shared/ui/Button";
import { Message } from "@shared/ui/Message";
import { Select } from "@shared/ui/Select";
import { TextInput } from "@shared/ui/TextInput";
import { PlusIcon, TrashIcon } from "@shared/ui/icons";
import { FIELD_KINDS, emptyOption, type DraftField, type DraftFieldKind } from "./draft";
import styles from "./ServiceBuilderPage.module.scss";

interface FieldEditorProps {
  field: DraftField;
  error: string | null;
  onChange: (field: DraftField) => void;
  onRemove: () => void;
}

/** One start option of the draft: kind picker plus the editors that kind needs. */
export function FieldEditor({ field, error, onChange, onRemove }: FieldEditorProps) {
  return (
    <div className={styles.fieldCard}>
      <div className={styles.fieldHead}>
        <Select
          label="kind"
          size="sm"
          options={FIELD_KINDS}
          value={field.type}
          onChange={(value) => onChange({ ...field, type: value as DraftFieldKind })}
        />
        <Button variant="icon" size="md" glyph={<TrashIcon />} aria-label="remove option" onClick={onRemove} />
      </div>

      <div className={styles.grid}>
        <TextInput
          label="key"
          size="sm"
          value={field.key}
          spellCheck={false}
          autoComplete="off"
          placeholder="model"
          hint="lowercase, used in the API"
          onChange={(event) => onChange({ ...field, key: event.target.value })}
        />
        <TextInput
          label="label"
          size="sm"
          value={field.label}
          placeholder="Model"
          onChange={(event) => onChange({ ...field, label: event.target.value })}
        />
      </div>

      {field.type === "select" ? <SelectEditor field={field} onChange={onChange} /> : null}
      {field.type === "secret" ? (
        <TextInput
          label="environment variable"
          size="sm"
          value={field.env}
          spellCheck={false}
          autoComplete="off"
          placeholder="MY_SERVICE_API_KEY"
          hint="the value is typed on the card and travels only through this env var"
          onChange={(event) => onChange({ ...field, env: event.target.value })}
        />
      ) : null}
      {field.type === "text" || field.type === "int" ? (
        <>
          <div className={styles.grid}>
            <TextInput
              label="default"
              size="sm"
              type={field.type === "int" ? "number" : "text"}
              value={field.default}
              onChange={(event) => onChange({ ...field, default: event.target.value })}
            />
            <TextInput
              label="environment variable (optional)"
              size="sm"
              value={field.env}
              spellCheck={false}
              autoComplete="off"
              placeholder="leave empty to pass as argument"
              onChange={(event) => onChange({ ...field, env: event.target.value })}
            />
          </div>
          <ArgsEditor label="argument prefix (before the value)" args={field.args} onChange={(args) => onChange({ ...field, args })} />
        </>
      ) : null}
      {field.type === "toggle" ? (
        <>
          <Select
            label="default"
            size="sm"
            options={[
              { value: "false", label: "off" },
              { value: "true", label: "on" },
            ]}
            value={field.default === "true" ? "true" : "false"}
            onChange={(value) => onChange({ ...field, default: value })}
          />
          <ArgsEditor label="arguments when on" args={field.trueArgs} onChange={(trueArgs) => onChange({ ...field, trueArgs })} />
        </>
      ) : null}

      {error !== null ? <Message tone="danger">{error}</Message> : null}
    </div>
  );
}

function SelectEditor({ field, onChange }: { field: DraftField; onChange: (field: DraftField) => void }) {
  const options = field.options;
  return (
    <>
      {options.map((option, index) => (
        <div key={index} className={styles.optionRow}>
          <TextInput
            label="value"
            size="sm"
            value={option.value}
            spellCheck={false}
            autoComplete="off"
            onChange={(event) =>
              onChange({ ...field, options: options.map((entry, at) => (at === index ? { ...entry, value: event.target.value } : entry)) })
            }
          />
          <TextInput
            label="shown as"
            size="sm"
            value={option.label}
            onChange={(event) =>
              onChange({ ...field, options: options.map((entry, at) => (at === index ? { ...entry, label: event.target.value } : entry)) })
            }
          />
          <TextInput
            label="arguments"
            size="sm"
            value={option.args.join(" ")}
            spellCheck={false}
            autoComplete="off"
            placeholder="--model large"
            hint="space separated"
            onChange={(event) =>
              onChange({
                ...field,
                options: options.map((entry, at) =>
                  at === index
                    ? { ...entry, args: event.target.value.trim() === "" ? [] : event.target.value.trim().split(/\s+/) }
                    : entry,
                ),
              })
            }
          />
          <Button
            variant="icon"
            size="md"
            glyph={<TrashIcon />}
            aria-label="remove choice"
            onClick={() => onChange({ ...field, options: options.filter((_, at) => at !== index) })}
          />
        </div>
      ))}
      <Actions align="start" className={styles.addRow}>
        <Button size="sm" glyph={<PlusIcon />} onClick={() => onChange({ ...field, options: [...options, emptyOption()] })}>
          add choice
        </Button>
        <Select
          label="default choice"
          size="sm"
          options={options
            .filter((option) => option.value.length > 0)
            .map((option) => ({ value: option.value, label: option.label || option.value }))}
          value={field.default}
          onChange={(value) => onChange({ ...field, default: value })}
        />
      </Actions>
    </>
  );
}

/** One-line-per-value editor for a string array. */
export function ArgsEditor({ label, args, onChange }: { label: string; args: string[]; onChange: (args: string[]) => void }) {
  return (
    <div className={styles.args}>
      <span className={styles.argsLabel}>{label}</span>
      {args.map((arg, index) => (
        <div key={index} className={styles.argRow}>
          <TextInput
            label={`argument ${index + 1}`}
            size="sm"
            value={arg}
            spellCheck={false}
            autoComplete="off"
            onChange={(event) => onChange(args.map((entry, at) => (at === index ? event.target.value : entry)))}
          />
          <Button
            variant="icon"
            size="md"
            glyph={<TrashIcon />}
            aria-label={`remove ${label}`}
            onClick={() => onChange(args.filter((_, at) => at !== index))}
          />
        </div>
      ))}
      <Button size="sm" glyph={<PlusIcon />} onClick={() => onChange([...args, ""])}>
        add argument
      </Button>
    </div>
  );
}


