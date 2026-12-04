import { Switch as GlassSwitch } from 'glisse';

interface Props {
  label: string;
  about?: string;
  checked: boolean;
  onChange: (next: boolean) => void;
}

export default function Switch({ label, about, checked, onChange }: Props) {
  return (
    // A label around a button: pressing the words presses the switch.
    <label className="flex w-full items-center justify-between gap-4 py-2 text-left">
      <span className="min-w-0">
        <span className="block font-medium">{label}</span>
        {about && <span className="block text-muted">{about}</span>}
      </span>
      <GlassSwitch aria-label={label} checked={checked} onCheckedChange={onChange} />
    </label>
  );
}
