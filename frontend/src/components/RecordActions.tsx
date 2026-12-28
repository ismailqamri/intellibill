"use client";
import { Ellipsis, Eye, Pencil, Trash2, Download, Wallet } from "lucide-react";
import { Button } from "./ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
  DropdownMenuItem,
} from "./ui/dropdown-menu";

type Action = { label: string; run: () => void; disabled?: boolean };
export default function RecordActions({
  name,
  actions,
}: {
  name: string;
  actions: (Action | false)[];
}) {
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="ib-more"
          aria-label={"Actions for " + name}
        >
          <Ellipsis />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" sideOffset={5} className="min-w-40">
        {actions.map((a) => {
          if (!a) return null;
          const Icon = a.label.startsWith("Delete")
            ? Trash2
            : a.label.startsWith("Edit")
              ? Pencil
              : a.label.includes("PDF")
                ? Download
                : a.label.includes("Payment")
                  ? Wallet
                  : Eye;
          return (
            <DropdownMenuItem
              key={a.label}
              disabled={a.disabled}
              variant={Icon === Trash2 ? "destructive" : "default"}
              onSelect={a.run}
            >
              <Icon />
              {a.label}
            </DropdownMenuItem>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
