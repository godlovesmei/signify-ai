import DatasetAccessGate from "@/components/features/dataset/DatasetAccessGate";
import DatasetPipeline from "@/components/features/dataset/DatasetPipeline";

export default function CuratorDatasetPage() {
  return <DatasetAccessGate role="curator"><DatasetPipeline /></DatasetAccessGate>;
}
