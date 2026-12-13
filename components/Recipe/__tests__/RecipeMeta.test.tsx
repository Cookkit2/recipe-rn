import React from "react";
import { render } from "@testing-library/react-native";
import RecipeMeta from "../Details/RecipeMeta";

jest.mock("~/components/ui/typography", () => ({ P: jest.requireActual("react-native").Text }));
jest.mock("lucide-uniwind", () => ({ ClockIcon: () => null, StarIcon: () => null }));

it("announces the time together and reads the star rating", async () => {
  const screen = await render(
    <RecipeMeta
      totalMinutes={15}
      readyByLabel={{ label: "Ready by 2 PM", time: "2 PM" }}
      difficultyStars={1}
    />
  );
  expect(screen.getByLabelText("Ready by 2 PM, 15 minutes")).toBeTruthy();
  expect(screen.getByLabelText("Difficulty, 1 out of 5 stars")).toBeTruthy();
});

it("omits missing metadata and uses a singular minute", async () => {
  const screen = await render(
    <RecipeMeta
      totalMinutes={1}
      readyByLabel={{ label: "Ready by noon", time: "noon" }}
      difficultyStars={0}
    />
  );
  expect(screen.getByLabelText("Ready by noon, 1 minute")).toBeTruthy();
  expect(screen.queryByLabelText(/Difficulty/)).toBeNull();
});
