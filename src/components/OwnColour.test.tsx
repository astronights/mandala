// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { OwnColourSheet } from "./OwnColour";

describe("OwnColourSheet", () => {
  it("previews soft tones by default, any colour on request, and hands back the pick", async () => {
    const onPick = vi.fn();
    const user = userEvent.setup();
    render(<OwnColourSheet onPick={onPick} onClose={() => {}} />);
    const preview = () => screen.getByTestId("own-preview").style.background;
    expect(screen.getByRole("button", { name: "Soft tones" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    const soft = preview();
    fireEvent.change(screen.getByRole("slider", { name: "Colour" }), { target: { value: "40" } });
    expect(preview()).not.toBe(soft);
    await user.click(screen.getByRole("button", { name: "Any colour" }));
    fireEvent.change(screen.getByRole("slider", { name: "Light" }), { target: { value: "0" } });
    await user.click(screen.getByRole("button", { name: "Use this colour" }));
    expect(onPick).toHaveBeenCalledWith("oklch(0.3 0.22 40)");
  });

  it("closes from the backdrop", async () => {
    const onClose = vi.fn();
    const user = userEvent.setup();
    render(<OwnColourSheet onPick={() => {}} onClose={onClose} />);
    await user.click(screen.getByRole("button", { name: "Close" }));
    expect(onClose).toHaveBeenCalled();
  });
});
