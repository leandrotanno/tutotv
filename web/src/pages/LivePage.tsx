import { ChannelGrid } from "../components/ChannelGrid";
import { SignalStatus } from "../components/SignalStatus";
import { useHealth } from "../hooks/useHealth";

export function LivePage() {
  const { state, retry } = useHealth();
  return (
    <>
      <SignalStatus state={state} onRetry={retry} />
      {state === "success" && <ChannelGrid />}
    </>
  );
}
