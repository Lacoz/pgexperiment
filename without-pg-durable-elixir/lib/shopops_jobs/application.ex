defmodule ShopopsJobs.Application do
  use Application

  @impl true
  def start(_type, _args) do
    port = String.to_integer(System.get_env("PORT") || "3006")

    children = [
      ShopopsJobs.Db,
      ShopopsJobs.Worker,
      {Bandit, plug: ShopopsJobs.Router, port: port, scheme: :http}
    ]

    opts = [strategy: :one_for_one, name: ShopopsJobs.Supervisor]
    Supervisor.start_link(children, opts)
  end
end
