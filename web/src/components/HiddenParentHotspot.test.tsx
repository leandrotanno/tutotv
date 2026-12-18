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
  it("é invisível, fixo no canto superior esquerdo e sem anel inicial", () => {
    render(<HiddenParentHotspot onUnlock={() => {}} />);
    expect(spot()).toHaveClass("fixed", "left-0", "top-0", "z-30", "h-16", "w-16");
    expect(screen.queryByTestId("hidden-parent-ring")).toBeNull();
  });

  it("soltar antes de 1,5s não mostra anel nem desbloqueia", () => {
    const onUnlock = vi.fn();
    render(<HiddenParentHotspot onUnlock={onUnlock} />);
    fireEvent.pointerDown(spot());
    advance(1400);
    expect(screen.queryByTestId("hidden-parent-ring")).toBeNull();
    fireEvent.pointerUp(spot());
    advance(5000);
    expect(screen.queryByTestId("hidden-parent-ring")).toBeNull();
    expect(onUnlock).not.toHaveBeenCalled();
  });

  it("segurar 2s mostra o anel sem desbloquear; soltar cancela e esconde", () => {
    const onUnlock = vi.fn();
    render(<HiddenParentHotspot onUnlock={onUnlock} />);
    fireEvent.pointerDown(spot());
    advance(2000);
    expect(screen.getByTestId("hidden-parent-ring")).toBeInTheDocument();
    expect(onUnlock).not.toHaveBeenCalled();
    fireEvent.pointerUp(spot());
    expect(screen.queryByTestId("hidden-parent-ring")).toBeNull();
    advance(5000);
    expect(onUnlock).not.toHaveBeenCalled();
  });

  it.each(["pointerCancel", "pointerLeave"] as const)("%s cancela", (ev) => {
    const onUnlock = vi.fn();
    render(<HiddenParentHotspot onUnlock={onUnlock} />);
    fireEvent.pointerDown(spot());
    advance(2000);
    fireEvent[ev](spot());
    expect(screen.queryByTestId("hidden-parent-ring")).toBeNull();
    advance(5000);
    expect(onUnlock).not.toHaveBeenCalled();
  });

  it("segurar 3s sai do fullscreen e chama onUnlock uma vez", () => {
    const onUnlock = vi.fn();
    const exit = vi.fn().mockRejectedValue(new Error("não está em fullscreen"));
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

  it("desbloqueia mesmo sem exitFullscreen disponível", () => {
    const onUnlock = vi.fn();
    render(<HiddenParentHotspot onUnlock={onUnlock} />);
    fireEvent.pointerDown(spot());
    advance(3000);
    expect(onUnlock).toHaveBeenCalledTimes(1);
  });
});
