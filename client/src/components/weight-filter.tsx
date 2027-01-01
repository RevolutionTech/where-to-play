import { useEffect, useState } from "react";
import { Slider } from "@/components/ui/slider";

export const MIN_WEIGHT = 1;
export const MAX_WEIGHT = 5;

/** An undefined bound does not limit the weight. */
export type WeightRange = { minWeight: number | undefined; maxWeight: number | undefined };

export function WeightFilter({
  minWeight,
  maxWeight,
  onCommit,
}: WeightRange & { onCommit: (range: WeightRange) => void }) {
  // The thumbs move during a drag, before the range is committed.
  const [thumbs, setThumbs] = useState([minWeight ?? MIN_WEIGHT, maxWeight ?? MAX_WEIGHT]);
  // The committed range can also change from outside, for example with the Back button.
  useEffect(() => {
    setThumbs([minWeight ?? MIN_WEIGHT, maxWeight ?? MAX_WEIGHT]);
  }, [minWeight, maxWeight]);
  const [low, high] = thumbs;

  return (
    <div className="flex items-center gap-3">
      <span className="text-sm font-medium">Weight</span>
      <Slider
        className="w-36"
        min={MIN_WEIGHT}
        max={MAX_WEIGHT}
        step={0.1}
        value={thumbs}
        thumbNames={["Minimum weight", "Maximum weight"]}
        onValueChange={setThumbs}
        onValueCommit={([newLow, newHigh]) =>
          onCommit({
            minWeight: newLow === MIN_WEIGHT ? undefined : newLow,
            maxWeight: newHigh === MAX_WEIGHT ? undefined : newHigh,
          })
        }
      />
      <span className="w-14 text-sm text-muted-foreground tabular-nums">
        {low === MIN_WEIGHT && high === MAX_WEIGHT
          ? "Any"
          : `${low?.toFixed(1)}–${high?.toFixed(1)}`}
      </span>
    </div>
  );
}
