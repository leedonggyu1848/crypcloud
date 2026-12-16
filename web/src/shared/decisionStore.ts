import { create } from "zustand";

type Decision = {
  message: string;
  initial?: string;
  resolve: (answer: string | null) => void;
};
export const useDecision = create<Decision | null>(() => null);

export function askName(message: string, initial: string) {
  return ask(message, initial);
}
export async function confirmAction(message: string) {
  return (await ask(message)) !== null;
}
function ask(message: string, initial?: string) {
  if (useDecision.getState()) return Promise.resolve(null);
  return new Promise<string | null>((resolve) => {
    useDecision.setState({ message, initial, resolve }, true);
  });
}
export function answer(value: string | null) {
  const pending = useDecision.getState();
  useDecision.setState(null, true);
  pending?.resolve(value);
}
