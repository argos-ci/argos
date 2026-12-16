import { invariant } from "@argos/util/invariant";
import { useAtom } from "jotai/react";

import { ColorSwatchPicker, ColorSwatchPickerItem } from "@/ui/ColorPicker";
import { Label } from "@/ui/Label";
import {
  Slider,
  SliderLabel,
  SliderOutput,
  SliderThumb,
  SliderTrack,
} from "@/ui/Slider";

import { overlayColorAtom, overlayOpacityAtom } from "../OverlayStyle";

/** How the changed pixels are painted: their color and how opaque it is. */
export function OverlaySettings() {
  return (
    <div className="flex flex-col gap-6">
      <ColorPicker />
      <OpacityPicker />
    </div>
  );
}

function OpacityPicker() {
  const [opacity, setOpacity] = useAtom(overlayOpacityAtom);
  return (
    <Slider
      min={50}
      max={100}
      value={opacity * 100}
      onValueChange={(value) => {
        invariant(typeof value === "number", "Opacity must be a number");
        setOpacity(value / 100);
      }}
    >
      <SliderLabel>Opacity</SliderLabel>
      <SliderOutput />
      <SliderTrack>
        <SliderThumb />
      </SliderTrack>
    </Slider>
  );
}

function ColorPicker() {
  const [color, setColor] = useAtom(overlayColorAtom);
  return (
    <div>
      <Label>Color</Label>
      <ColorSwatchPicker value={color} onChange={setColor}>
        <ColorSwatchPickerItem color="#FF5470" />
        <ColorSwatchPickerItem color="#FF007C" />
        <ColorSwatchPickerItem color="#FD3A4A" />
        <ColorSwatchPickerItem color="#FFAA1D" />
        <ColorSwatchPickerItem color="#299617" />
        <ColorSwatchPickerItem color="#2243B6" />
        <ColorSwatchPickerItem color="#5DADEC" />
        <ColorSwatchPickerItem color="#5946B2" />
        <ColorSwatchPickerItem color="#000" />
      </ColorSwatchPicker>
    </div>
  );
}
