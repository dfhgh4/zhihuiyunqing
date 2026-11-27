import { LoadingState } from "@/components/states";

export default function RootLoading() {
  return <LoadingState label="正在加载页面…" lines={5} />;
}
