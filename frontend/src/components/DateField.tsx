"use client";
import { useState } from "react";
import { CalendarDays } from "lucide-react";
import { format, parseISO } from "date-fns";
import { Button } from "./ui/button";
import { Calendar } from "./ui/calendar";
import { Popover, PopoverTrigger, PopoverContent } from "./ui/popover";

type Props = {
  label: string;
  value: string;
  onChange: (value: string) => void;
  min?: string;
  max?: string;
  required?: boolean;
};
export default function DateField({
  label,
  value,
  onChange,
  min,
  max,
  required,
}: Props) {
  const [open, setOpen] = useState(false);
  const selected = value ? parseISO(value) : undefined;
  function choose(date?: Date) {
    if (!date && required) return;
    onChange(date ? format(date, "yyyy-MM-dd") : "");
    setOpen(false);
  }
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          className="ib-date"
          variant="outline"
          aria-label={label + ", " + (value || "Any date")}
        >
          <CalendarDays />
          {selected ? format(selected, "dd MMM yyyy") : "Any date"}
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-auto p-0" align="start">
        <Calendar
          mode="single"
          selected={selected}
          defaultMonth={selected || (max ? parseISO(max) : undefined)}
          onSelect={choose}
          disabled={(day) =>
            Boolean(
              (min && format(day, "yyyy-MM-dd") < min) ||
              (max && format(day, "yyyy-MM-dd") > max),
            )
          }
        />
        {!required && (
          <Button
            type="button"
            className="w-full"
            variant="ghost"
            onClick={() => choose()}
          >
            Clear date
          </Button>
        )}
      </PopoverContent>
    </Popover>
  );
}
