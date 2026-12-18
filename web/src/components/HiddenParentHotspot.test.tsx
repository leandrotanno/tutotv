import { act, fireEvent, render, screen } from "@testing-library/react";
import { HiddenParentHotspot } from "./HiddenParentHotspot";

const spot = () => screen.getByTestId("hidden-parent-hotspot");
const advance = (ms: number) => act(() => vi.advanceTimersByTime(ms));

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  delete (document as { exitFullscreen?: unknown }).exitFullscreen;
});

describe("HiddenParentHotspot", () => {
  it("é um botão redondo visível no canto inferior esquerdo, sem anel inicial", () => {
    render(<HiddenParentHotspot onUnlock={() => {}} />);
    expect(spot().tagName).toBe("BUTTON");
    expect(spot()).toHaveClass("fixed", "bottom-3", "left-3", "z-50", "rounded-full");
    expect(screen.getByRole("button", { name: /segure por 3 segundos/i })).toBe(spot());
    expect(screen.queryByTestId("hidden-parent-ring")).toBeNull();
  });

  it("mostra o anel SVG de progresso enquanto pressiona e some ao soltar sem desbloquear", () => {
    const onUnlock = vi.fn();
    render(<HiddenParentHotspot onUnlock={onUnlock} />);
    fireEvent.pointerDown(spot());
    advance(100);
    expect(screen.getByTestId("hidden-parent-ring").tagName.toLowerCase()).toBe("svg");
    expect(screen.getByTestId("hidden-parent-progress")).toHaveClass("hp-ring-progress");
    advance(2800);
    fireEvent.pointerUp(spot());
    expect(screen.queryByTestId("hidden-parent-ring")).toBeNull();
    advance(5000);
    expect(onUnlock).not.toHaveBeenCalled();
  });

  it.each(["pointerCancel", "pointerLeave"] as const)("%s cancela e reseta sem navegar", (ev) => {
    const onUnlock = vi.fn();
    const exit = vi.fn().mockResolvedValue(undefined);
    (document as { exitFullscreen?: unknown }).exitFullscreen = exit;
    render(<HiddenParentHotspot onUnlock={onUnlock} />);
    fireEvent.pointerDown(spot());
    advance(2000);
    fireEvent[ev](spot());
    expect(screen.queryByTestId("hidden-parent-ring")).toBeNull();
    advance(5000);
    expect(onUnlock).not.toHaveBeenCalled();
    expect(exit).not.toHaveBeenCalled();
  });

  it("segurar 3s sai do fullscreen e chama onUnlock uma vez", () => {
    const onUnlock = vi.fn();
    const exit = vi.fn().mockResolvedValue(undefined);
    (document as { exitFullscreen?: unknown }).exitFullscreen = exit;
    render(<HiddenParentHotspot onUnlock={onUnlock} />);
    fireEvent.pointerDown(spot());
    advance(2999);
    expect(onUnlock).not.toHaveBeenCalled();
    advance(1);
    expect(exit).toHaveBeenCalledTimes(1);
    expect(onUnlock).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId("hidden-parent-ring")).toBeNull();
    advance(5000);
    expect(onUnlock).toHaveBeenCalledTimes(1);
  });

  it("desbloqueia mesmo sem exitFullscreen ou se ele rejeitar", () => {
    const onUnlock = vi.fn();
    render(<HiddenParentHotspot onUnlock={onUnlock} />);
    fireEvent.pointerDown(spot());
    advance(3000);
    expect(onUnlock).toHaveBeenCalledTimes(1);
    (document as { exitFullscreen?: unknown }).exitFullscreen = vi.fn().mockRejectedValue(new Error("não está em fullscreen"));
    fireEvent.pointerDown(spot());
    advance(3000);
    expect(onUnlock).toHaveBeenCalledTimes(2);
  });

  it("paleta: Gruvbox Light no Dia e escura na Noite, também no anel", () => {
    const { rerender } = render(<HiddenParentHotspot theme="day" onUnlock={() => {}} />);
    expect(spot()).toHaveClass("bg-[#ebdbb2]/90", "border-[#d5c4a1]");
    fireEvent.pointerDown(spot());
    expect(screen.getByTestId("hidden-parent-progress")).toHaveAttribute("stroke", "#b57614");
    fireEvent.pointerUp(spot());
    rerender(<HiddenParentHotspot theme="night" onUnlock={() => {}} />);
    expect(spot()).toHaveClass("bg-black/40");
    fireEvent.pointerDown(spot());
    expect(screen.getByTestId("hidden-parent-progress")).toHaveAttribute("stroke", "#ffd23f");
  });
});
