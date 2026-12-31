import { useParams } from "react-router";
import GameRecapContainer from "./GameRecapContainer";

export default function GameRecapRoute() {
  const { slug = "", recap = "" } = useParams();
  return <GameRecapContainer slug={slug} name={recap} />;
}
