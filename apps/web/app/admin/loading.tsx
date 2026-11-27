import { LoadingState } from "@/components/states";

export default function AdminLoading() {
  return <LoadingState label="正在加载机构数据…" lines={4} />;
}
