import { LoadingState } from "@/components/states";

export default function InternalLoading() {
  return <LoadingState label="正在加载内容数据…" lines={4} />;
}
