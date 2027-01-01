import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";

export function FilterSwitch(props: {
  id: string;
  label: string;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
}) {
  return (
    <div className="flex items-center gap-2">
      <Switch id={props.id} checked={props.checked} onCheckedChange={props.onCheckedChange} />
      <Label htmlFor={props.id}>{props.label}</Label>
    </div>
  );
}
