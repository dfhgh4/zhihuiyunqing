import { LoadingState } from "@/components/states";

export default function ParentLoading() {
  return <LoadingState label="正在加载孩子的学习数据…" lines={3} />;
}
