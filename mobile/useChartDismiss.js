import {useEffect,useRef} from "react";

// Linked charts share a setter so their trackers and tooltip buttons act as one selection.
const selections = new WeakMap();
export function useChartDismiss(active, setSelection) {
  const ref = useRef(null);
  useEffect(() => {
    const node = ref.current;
    const doc = node?.ownerDocument;
    if (!active || !doc || !setSelection) return;
    selections.set(node, setSelection);
    const outside = event => {
      if (!event.composedPath().some(element => selections.get(element) === setSelection)) {
        setSelection(null);
      }
    };
    doc.addEventListener("pointerdown", outside, true);
    doc.addEventListener("click", outside, true);
    return () => {
      selections.delete(node);
      doc.removeEventListener("pointerdown", outside, true);
      doc.removeEventListener("click", outside, true);
    };
  }, [active, setSelection]);
  return ref;
}
