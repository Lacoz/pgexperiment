defmodule ShopopsJobs.MixProject do
  use Mix.Project

  def project do
    [
      app: :shopops_jobs,
      version: "0.1.0",
      elixir: "~> 1.17",
      start_permanent: Mix.env() == :prod,
      deps: deps()
    ]
  end

  def application do
    [
      extra_applications: [:logger],
      mod: {ShopopsJobs.Application, []}
    ]
  end

  defp deps do
    [
      {:bandit, "~> 1.6"},
      {:plug, "~> 1.16"},
      {:jason, "~> 1.4"},
      {:postgrex, "~> 0.20"},
      {:req, "~> 0.5"}
    ]
  end
end
