import { useParams } from "react-router";
import GameRecapsContainer from "./GameRecapsContainer";

export default function GameRecapsRoute() {
  const { slug = "" } = useParams();
  return <GameRecapsContainer slug={slug} />;
}
