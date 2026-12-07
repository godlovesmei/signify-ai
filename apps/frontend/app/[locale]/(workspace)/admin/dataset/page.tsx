import DatasetAccessGate from "@/components/features/dataset/DatasetAccessGate";
import DatasetAdminConsole from "@/components/features/dataset/DatasetAdminConsole";

export default function AdminDatasetPage() {
  return <DatasetAccessGate role="admin"><DatasetAdminConsole /></DatasetAccessGate>;
}
