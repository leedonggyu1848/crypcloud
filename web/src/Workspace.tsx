import { useQuery } from "@tanstack/react-query";
import { browse } from "./generated/client";

export default function Workspace({ logout }: { logout: () => Promise<void> }) {
  const { data } = useQuery({ queryKey: ["library"], queryFn: () => browse() });
  return (
    <main>
      <h1>CrypCloud</h1>
      <p>내 저장소 · {data?.files?.length}개</p>
      <button onClick={logout}>로그아웃</button>
    </main>
  );
}
